import pool from "../config/database.js";
import {
  moderateChatMessage,
  AIServiceError
} from "./ai.service.js";
import {
  bucketForRuns,
  oversFromLegalBalls,
  runRate,
  scorePrediction
} from "./prediction.util.js";
import { ServiceError } from "./service-error.js";
import { broadcastChat } from "../websocket/hub.js";

const validBuckets = new Set(["0-5", "6-10", "11+"]);

function normalizeQuestion(value) {
  return value.toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionsPhrase(normalized, phrase) {
  if (!phrase) return false;
  return new RegExp(`(?:^| )${escapeRegex(phrase)}(?: |$)`).test(normalized);
}

function classifyGroundedQuestion(question, players) {
  const normalized = normalizeQuestion(question);

  if (
    /\bwho\b.*\bbatting\b/.test(normalized) ||
    /\bwho\b.*\bat the crease\b/.test(normalized) ||
    /\bcurrent batters?\b/.test(normalized) ||
    /\bbatters?\b.*\bcrease\b/.test(normalized) ||
    /\bon strike\b/.test(normalized)
  ) {
    return { intent: "current_batters" };
  }

  if (
    /\b(current|latest|live) score\b/.test(normalized) ||
    /\bwhat(?:\s+is|\s+s)? the score\b/.test(normalized) ||
    /\bscore right now\b/.test(normalized) ||
    /^score$/.test(normalized) ||
    /\bmatch score\b/.test(normalized) ||
    /\bteam score\b/.test(normalized)
  ) {
    return { intent: "score" };
  }

  if (
    /\bhow many wickets?\b/.test(normalized) ||
    /\bnumber of wickets?\b/.test(normalized) ||
    /\bwickets? (fallen|lost|down)\b/.test(normalized) ||
    /^wickets?$/.test(normalized)
  ) {
    return { intent: "wickets" };
  }

  if (
    /\b(current )?run rate\b/.test(normalized) ||
    /\bcrr\b/.test(normalized) ||
    /\bruns per over\b/.test(normalized)
  ) {
    return { intent: "run_rate" };
  }

  const asksRuns = /\b(runs?|scored|score|batting stats?)\b/.test(normalized);
  if (asksRuns) {
    const fullNameMatch = players.find(row =>
      mentionsPhrase(normalized, normalizeQuestion(row.name))
    );
    if (fullNameMatch) {
      return { intent: "player_runs", player_name: fullNameMatch.name };
    }

    const tokenMatches = players.filter(row => {
      const tokens = normalizeQuestion(row.name).split(" ").filter(token => token.length >= 3);
      return tokens.some(token => mentionsPhrase(normalized, token));
    });
    if (tokenMatches.length === 1) {
      return { intent: "player_runs", player_name: tokenMatches[0].name };
    }
  }

  return { intent: "unsupported" };
}

export async function createPrediction(matchId, userId, input) {
  input = input || {};
  const inningsNumber = Number(input.innings);
  const overNumber = Number(input.over);

  if (
    !Number.isSafeInteger(inningsNumber) ||
    inningsNumber < 1 ||
    !Number.isSafeInteger(overNumber) ||
    overNumber < 1 ||
    !validBuckets.has(input.bucket)
  ) {
    throw new ServiceError(400, "Invalid prediction");
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const match = await client.query(
      "SELECT status, overs_limit FROM matches WHERE id = $1 FOR UPDATE",
      [matchId]
    );

    if (!match.rowCount) throw new ServiceError(404, "Match not found");

    const result = await client.query(`
      SELECT * FROM innings
      WHERE match_id = $1 AND innings_number = $2
      FOR UPDATE
    `, [matchId, inningsNumber]);

    if (!result.rowCount) throw new ServiceError(404, "Innings not found");

    const innings = result.rows[0];
    const legalBalls = Number(innings.legal_balls);
    const nextOver = Math.ceil(legalBalls / 6) + 1;
    const oversLimit = Number(match.rows[0].overs_limit);

    if (
      match.rows[0].status !== "live" ||
      innings.status !== "active" ||
      legalBalls >= oversLimit * 6 ||
      Number(innings.wickets) >= 10 ||
      overNumber !== nextOver ||
      overNumber > oversLimit ||
      legalBalls > (overNumber - 1) * 6
    ) {
      throw new ServiceError(409, "Predictions are locked for this over");
    }

    const inserted = await client.query(`
      INSERT INTO predictions (
        match_id, innings_number, over_number, user_id, bucket
      )
      VALUES ($1,$2,$3,$4,$5)
      RETURNING id, match_id, innings_number, over_number, user_id, bucket, created_at
    `, [matchId, inningsNumber, overNumber, String(userId), input.bucket]);

    await client.query("COMMIT");
    return inserted.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    if (error instanceof ServiceError) throw error;
    if (error.code === "23505") {
      throw new ServiceError(409, "A prediction already exists for this over");
    }
    throw error;
  } finally {
    client.release();
  }
}

async function listPredictionResults(matchId, userId) {
  const values = [matchId];
  const userFilter = userId === undefined
    ? ""
    : "AND p.user_id = $2";

  if (userId !== undefined) values.push(String(userId));

  const result = await pool.query(`
    SELECT p.id, p.match_id, p.innings_number, p.over_number,
      p.user_id, p.bucket, p.created_at, u.name,
      i.status AS innings_status, i.legal_balls,
      COALESCE(SUM(b.total_runs), 0)::integer AS actual_runs
    FROM predictions p
    JOIN innings i
      ON i.match_id = p.match_id
      AND i.innings_number = p.innings_number
    LEFT JOIN users u ON u.id = p.user_id
    LEFT JOIN balls b
      ON b.innings_id = i.id
      AND b.over_number = p.over_number
    WHERE p.match_id = $1 ${userFilter}
    GROUP BY p.id, u.name, i.status, i.legal_balls
    ORDER BY p.innings_number DESC, p.over_number DESC, p.created_at DESC
  `, values);

  return result.rows.map(row => {
    const complete = row.innings_status === "completed" ||
      Number(row.legal_balls) >= Number(row.over_number) * 6;
    const actualRuns = complete ? Number(row.actual_runs) : null;

    return {
      id: row.id,
      matchId: row.match_id,
      innings: Number(row.innings_number),
      over: Number(row.over_number),
      userId: row.user_id,
      userName: row.name,
      bucket: row.bucket,
      createdAt: row.created_at,
      actualRuns,
      points: actualRuns === null ? null : scorePrediction(row.bucket, actualRuns)
    };
  });
}

export async function getPredictionHistory(matchId, userId) {
  return listPredictionResults(matchId, userId);
}

export async function getLeaderboard(matchId, currentUserId) {
  const predictions = await listPredictionResults(matchId);
  const totals = new Map();

  for (const prediction of predictions) {
    let user = totals.get(prediction.userId);

    if (!user) {
      user = {
        userId: prediction.userId,
        name: prediction.userName || "Fan",
        points: 0,
        predictions: 0,
        exactPredictions: 0,
        completedPredictions: 0
      };
      totals.set(prediction.userId, user);
    }

    user.predictions++;
    if (prediction.points !== null) {
      user.completedPredictions++;
      user.points += prediction.points;
      if (prediction.points === 10) user.exactPredictions++;
    }
  }

  const leaderboard = [...totals.values()]
    .sort((a, b) =>
      b.points - a.points ||
      b.exactPredictions - a.exactPredictions ||
      b.completedPredictions - a.completedPredictions ||
      a.name.localeCompare(b.name)
    )
    .map((user, index) => ({ rank: index + 1, ...user }));

  return {
    leaderboard,
    currentUserRank: leaderboard.find(
      user => user.userId === String(currentUserId)
    )?.rank ?? null
  };
}

async function consumeChatAttempt(matchId, userId, database) {
  const client = await database.connect();

  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [`${matchId}:${userId}`]
    );
    await client.query(`
      DELETE FROM fan_chat_attempts
      WHERE created_at < NOW() - INTERVAL '1 minute'
    `);

    const count = await client.query(`
      SELECT COUNT(*)::integer AS count
      FROM fan_chat_attempts
      WHERE match_id = $1 AND user_id = $2
        AND created_at > NOW() - INTERVAL '10 seconds'
    `, [matchId, String(userId)]);

    if (count.rows[0].count >= 5) {
      await client.query("ROLLBACK");
      throw new ServiceError(429, "Chat rate limit exceeded");
    }

    await client.query(`
      INSERT INTO fan_chat_attempts (match_id, user_id)
      VALUES ($1,$2)
    `, [matchId, String(userId)]);
    await client.query("COMMIT");
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function createChatMessage(matchId, userId, input, {
  database = pool,
  moderate = moderateChatMessage,
  broadcast = broadcastChat
} = {}) {
  const text = typeof input?.text === "string" ? input.text.trim() : "";

  if (!text || text.length > 500) {
    throw new ServiceError(400, "Message must contain 1 to 500 characters");
  }

  const matchResult = await database.query(
    "SELECT id FROM matches WHERE id = $1",
    [matchId]
  );
  if (!matchResult.rowCount) {
    throw new ServiceError(404, "Match not found");
  }

  await consumeChatAttempt(matchId, userId, database);

  let moderation;
  try {
    moderation = await moderate(text);
  } catch (error) {
    if (error instanceof AIServiceError) {
      throw new ServiceError(503, "Chat moderation is temporarily unavailable");
    }
    throw error;
  }

  if (typeof moderation.abusive !== "boolean") {
    throw new ServiceError(503, "Chat moderation returned an invalid result");
  }
  if (moderation.abusive) {
    throw new ServiceError(422, "Message was rejected by moderation");
  }

  const user = await database.query(
    "SELECT name FROM users WHERE id::text = $1",
    [String(userId)]
  );

  if (!user.rowCount) throw new ServiceError(401, "User not found");

  const result = await database.query(`
    INSERT INTO chat_messages (match_id, user_id, text, moderation_status)
    VALUES ($1,$2,$3,'approved')
    RETURNING id, match_id, user_id, text, created_at
  `, [matchId, String(userId), text]);

  const message = {
    id: result.rows[0].id,
    match_id: result.rows[0].match_id,
    user_id: result.rows[0].user_id,
    user_name: user.rows[0].name,
    text: result.rows[0].text,
    created_at: result.rows[0].created_at
  };

  broadcast(message);
  return message;
}

export async function getChatMessages(matchId) {
  const result = await pool.query(`
    SELECT recent.id, recent.match_id, recent.user_id,
      users.name AS user_name, recent.text, recent.created_at
    FROM (
      SELECT id, match_id, user_id, text, created_at
      FROM chat_messages
      WHERE match_id = $1 AND moderation_status = 'approved'
      ORDER BY created_at DESC, id DESC
      LIMIT 100
    ) recent
    LEFT JOIN users ON users.id = recent.user_id
    ORDER BY recent.created_at ASC, recent.id ASC
  `, [matchId]);

  return result.rows;
}

export async function answerMatchQuestion(matchId, question, dependencies = {}) {
  if (typeof question !== "string" || !question.trim() || question.length > 500) {
    throw new ServiceError(400, "Question must contain 1 to 500 characters");
  }

  const database = dependencies.database || pool;
  const matchResult = await database.query(
    "SELECT id FROM matches WHERE id = $1",
    [matchId]
  );

  if (!matchResult.rowCount) throw new ServiceError(404, "Match not found");

  const inningsResult = await database.query(`
    SELECT i.*, striker.name AS striker_name,
      non_striker.name AS non_striker_name
    FROM innings i
    LEFT JOIN players striker ON striker.id = i.striker_id
    LEFT JOIN players non_striker ON non_striker.id = i.non_striker_id
    WHERE i.match_id = $1
    ORDER BY (i.status = 'active') DESC, i.innings_number DESC
    LIMIT 1
  `, [matchId]);

  if (!inningsResult.rowCount) {
    return { answer: "That information is unavailable in the stored match data." };
  }

  const innings = inningsResult.rows[0];
  const playerResult = await database.query(`
    SELECT p.name,
      COALESCE(SUM(b.runs_batter), 0)::integer AS runs
    FROM players p
    LEFT JOIN balls b
      ON b.batter_id = p.id
      AND b.match_id = $1
    WHERE p.match_id = $1
    GROUP BY p.id, p.name
    ORDER BY p.name
  `, [matchId]);
  const classification = classifyGroundedQuestion(
    question.trim(),
    playerResult.rows
  );

  switch (classification.intent) {
    case "current_batters":
      if (!innings.striker_name && !innings.non_striker_name) break;
      return {
        answer: `Currently batting: ${[
          innings.striker_name,
          innings.non_striker_name
        ].filter(Boolean).join(" and ")}.`
      };
    case "score":
      return {
        answer: `${innings.batting_team} are ${innings.total_runs}/${innings.wickets} after ${oversFromLegalBalls(Number(innings.legal_balls))} overs.`
      };
    case "wickets": {
      const count = Number(innings.wickets);
      return {
        answer: `${count} ${count === 1 ? "wicket has" : "wickets have"} fallen.`
      };
    }
    case "run_rate":
      return {
        answer: `The run rate is ${runRate(Number(innings.total_runs), Number(innings.legal_balls)).toFixed(2)} runs per over.`
      };
    case "player_runs": {
      const requested = String(classification.player_name || "").trim().toLocaleLowerCase();
      const player = playerResult.rows.find(
        row => row.name.toLocaleLowerCase() === requested
      );

      if (!player) break;
      return { answer: `${player.name} has scored ${player.runs} runs in this match.` };
    }
  }

  return { answer: "That information is unavailable in the stored match data." };
}

export async function getBallCommentary(matchId, since = 0) {
  const result = await pool.query(`
    SELECT b.match_id, b.seq, i.innings_number,
      b.commentary, b.created_at
    FROM balls b
    JOIN innings i ON i.id = b.innings_id
    WHERE b.match_id = $1 AND b.seq > $2
      AND b.commentary IS NOT NULL
    ORDER BY b.seq ASC
  `, [matchId, since]);

  return result.rows.map(row => ({ ...row, seq: Number(row.seq) }));
}

export async function getInningsSummaries(matchId) {
  const result = await pool.query(`
    SELECT match_id, innings_number, highlights, created_at
    FROM innings_summaries
    WHERE match_id = $1
    ORDER BY innings_number ASC
  `, [matchId]);

  return result.rows;
}

export function predictionBucketForRuns(runs) {
  return bucketForRuns(runs);
}
