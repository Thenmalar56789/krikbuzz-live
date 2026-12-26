import pool from "../config/database.js";
import { generateDelivery } from "../simulator/cricket.engine.js";
import { broadcastBall } from "../websocket/hub.js";
import {
  generateBallCommentary,
  generateInningsSummary
} from "./commentary.service.js";
import { notifyWicket } from "./push.service.js";

let missingAIWarningLogged = false;

function queueAIWork(label, work) {
  if (process.env.GEMINI_BACKGROUND_AI_ENABLED !== "true") return;

  if (!process.env.GEMINI_API_KEY) {
    if (!missingAIWarningLogged) {
      console.warn("AI services are disabled: GEMINI_API_KEY is not configured");
      missingAIWarningLogged = true;
    }
    return;
  }

  void work().catch(error => {
    const causeCode = error?.cause?.status ?? error?.cause?.code;
    const cause = typeof causeCode === "string" || typeof causeCode === "number"
      ? ` [cause ${causeCode}]`
      : "";
    console.error(`${label} failed: ${error.message}${cause}`);
  });
}

export async function getMatches() {
  const result = await pool.query(`
    SELECT m.*,
      COALESCE(i.total_runs, 0) AS runs,
      COALESCE(i.wickets, 0) AS wickets,
      COALESCE(i.legal_balls, 0) AS legal_balls
    FROM matches m
    LEFT JOIN innings i
      ON i.match_id = m.id
      AND i.status = 'active'
    ORDER BY m.created_at DESC
  `);

  return result.rows;
}

export async function getBalls(matchId, since = 0) {
  const result = await pool.query(`
    SELECT b.*, i.innings_number, i.batting_team, i.bowling_team
    FROM balls b
    JOIN innings i ON i.id = b.innings_id
    WHERE b.match_id = $1 AND b.seq > $2
    ORDER BY b.seq ASC
  `, [matchId, since]);

  return result.rows;
}

async function startNextInnings(client, matchId, innings) {
  const battingTeam = innings.bowling_team;
  const bowlingTeam = innings.batting_team;

  const batters = await client.query(`
    SELECT id FROM players
    WHERE match_id = $1 AND team = $2
    ORDER BY batting_order
    LIMIT 2
  `, [matchId, battingTeam]);

  const bowler = await client.query(`
    SELECT id FROM players
    WHERE match_id = $1 AND team = $2
    ORDER BY batting_order
    LIMIT 1 OFFSET 6
  `, [matchId, bowlingTeam]);

  if (batters.rowCount < 2 || !bowler.rowCount) {
    throw new Error("Cannot start next innings: required players not found");
  }

  const result = await client.query(`
    INSERT INTO innings (
      match_id, innings_number, batting_team, bowling_team,
      striker_id, non_striker_id, current_bowler_id, status
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,'active')
    RETURNING *
  `, [
    matchId,
    Number(innings.innings_number) + 1,
    battingTeam,
    bowlingTeam,
    batters.rows[0].id,
    batters.rows[1].id,
    bowler.rows[0].id
  ]);

  return result.rows[0];
}

export async function simulateBall(matchId = "demo") {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const match = await client.query(`
      SELECT * FROM matches WHERE id = $1 FOR UPDATE
    `, [matchId]);

    if (!match.rowCount) throw new Error("Match not found");

    if (match.rows[0].status !== "live") {
      await client.query("COMMIT");
      return null;
    }

    const inningsResult = await client.query(`
      SELECT * FROM innings
      WHERE match_id = $1 AND status = 'active'
      ORDER BY innings_number DESC
      LIMIT 1 FOR UPDATE
    `, [matchId]);

    let innings = inningsResult.rows[0];
    let completedInnings = null;

    const legalBallLimit = Number(match.rows[0].overs_limit) * 6;

    if (!innings) {
      const previousInnings = await client.query(`
        SELECT * FROM innings
        WHERE match_id = $1 AND status = 'completed'
        ORDER BY innings_number DESC
        LIMIT 1 FOR UPDATE
      `, [matchId]);

      if (!previousInnings.rowCount) {
        await client.query("COMMIT");
        return null;
      }

      completedInnings = previousInnings.rows[0];
      const nextNumber = Number(completedInnings.innings_number) + 1;
      const existingNext = await client.query(`
        SELECT id, status FROM innings
        WHERE match_id = $1 AND innings_number = $2
        FOR UPDATE
      `, [matchId, nextNumber]);

      if (existingNext.rowCount) {
        throw new Error(
          `Innings ${nextNumber} exists but is not active`
        );
      }

      innings = await startNextInnings(client, matchId, completedInnings);
      await client.query(
        "UPDATE matches SET current_innings = $2 WHERE id = $1",
        [matchId, innings.innings_number]
      );
    } else if (
      Number(innings.legal_balls) >= legalBallLimit ||
      Number(innings.wickets) >= 10
    ) {
      await client.query(`
        UPDATE innings
        SET status = 'completed', completed_at = NOW()
        WHERE id = $1
      `, [innings.id]);

      completedInnings = innings;
      innings = await startNextInnings(client, matchId, innings);
      await client.query(
        "UPDATE matches SET current_innings = $2 WHERE id = $1",
        [matchId, innings.innings_number]
      );
    }

    const delivery = generateDelivery();

    const seq = Number(match.rows[0].next_seq);
    const totalRuns = delivery.runs + delivery.extras;

    const legalBalls = innings.legal_balls +
      (delivery.legal ? 1 : 0);

    const wickets = innings.wickets +
      (delivery.wicket ? 1 : 0);

    let striker = innings.striker_id;
    let nonStriker = innings.non_striker_id;
    let currentBowler = innings.current_bowler_id;

    if (delivery.wicket) {
      const next = await client.query(`
        SELECT id FROM players
        WHERE match_id = $1 AND team = $2
        AND batting_order > (
          SELECT batting_order FROM players WHERE id = $3
        )
        ORDER BY batting_order LIMIT 1
      `, [matchId, innings.batting_team, striker]);

      striker = next.rows[0]?.id || striker;
    } else if (totalRuns % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    if (delivery.legal && legalBalls % 6 === 0) {
      [striker, nonStriker] = [nonStriker, striker];

      const nextBowler = await client.query(`
        SELECT id FROM players
        WHERE match_id = $1 AND team = $2 AND role = 'bowler'
        ORDER BY CASE
          WHEN batting_order > (
            SELECT batting_order FROM players WHERE id = $3
          ) THEN 0
          ELSE 1
        END, batting_order
        LIMIT 1
      `, [matchId, innings.bowling_team, currentBowler]);

      if (nextBowler.rowCount && nextBowler.rows[0].id !== currentBowler) {
        currentBowler = nextBowler.rows[0].id;
      }
    }

    const overNumber = Math.floor(innings.legal_balls / 6) + 1;
    const ballNumber = innings.legal_balls % 6 + 1;

    const ball = await client.query(`
      INSERT INTO balls (
        match_id, innings_id, seq, over_number, ball_number,
        batter_id, bowler_id, runs_batter, extras,
        total_runs, extra_type, wicket, wicket_type, is_legal
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      RETURNING *
    `, [
      matchId,
      innings.id,
      seq,
      overNumber,
      ballNumber,
      innings.striker_id,
      innings.current_bowler_id,
      delivery.runs,
      delivery.extras,
      totalRuns,
      delivery.extraType,
      delivery.wicket,
      delivery.wicketType,
      delivery.legal
    ]);

    const batterBallsFaced = delivery.legal || delivery.extraType === "no_ball"
      ? 1
      : 0;

    await client.query(`
      WITH player_stats AS (
        UPDATE players
        SET runs_scored = COALESCE(runs_scored, 0) +
              CASE WHEN id = $1 THEN $3 ELSE 0 END,
            balls_faced = COALESCE(balls_faced, 0) +
              CASE WHEN id = $1 THEN $4 ELSE 0 END,
            fours = COALESCE(fours, 0) +
              CASE WHEN id = $1 THEN $5 ELSE 0 END,
            sixes = COALESCE(sixes, 0) +
              CASE WHEN id = $1 THEN $6 ELSE 0 END,
            runs_conceded = COALESCE(runs_conceded, 0) +
              CASE WHEN id = $2 THEN $7 ELSE 0 END,
            wickets_taken = COALESCE(wickets_taken, 0) +
              CASE WHEN id = $2 THEN $8 ELSE 0 END,
            overs_bowled = CASE WHEN id = $2 THEN (
              SELECT (legal_ball_count / 6)::numeric +
                (legal_ball_count % 6)::numeric / 10
              FROM (
                SELECT COUNT(*) FILTER (WHERE is_legal) AS legal_ball_count
                FROM balls
                WHERE bowler_id = $2
              ) bowler_stats
            ) ELSE overs_bowled END
        WHERE id IN ($1, $2)
      ),
      updated_innings AS (
        UPDATE innings
        SET total_runs = total_runs + $7,
            wickets = $9,
            legal_balls = $10,
            striker_id = $11,
            non_striker_id = $12,
            current_bowler_id = $13
        WHERE id = $14
      )
      UPDATE matches
      SET next_seq = next_seq + 1,
          last_ball_at = NOW(),
          current_innings = $15
      WHERE id = $16
    `, [
      innings.striker_id,
      innings.current_bowler_id,
      delivery.runs,
      batterBallsFaced,
      delivery.runs === 4 ? 1 : 0,
      delivery.runs === 6 ? 1 : 0,
      totalRuns,
      delivery.wicket ? 1 : 0,
      wickets,
      legalBalls,
      striker,
      nonStriker,
      currentBowler,
      innings.id,
      innings.innings_number,
      matchId
    ]);

    const overCompleted = delivery.legal && legalBalls % 6 === 0;
    const inningsCompleted = wickets >= 10 || legalBalls >= legalBallLimit;

    if (overCompleted || inningsCompleted) {
      await client.query(`
        WITH actual AS (
          SELECT COALESCE(SUM(total_runs), 0)::integer AS runs
          FROM balls
          WHERE innings_id = $2 AND over_number = $4
        )
        UPDATE predictions p
        SET points = CASE
          WHEN ABS(
            CASE p.bucket
              WHEN '0-5' THEN 0
              WHEN '6-10' THEN 1
              ELSE 2
            END
            -
            CASE
              WHEN actual.runs <= 5 THEN 0
              WHEN actual.runs <= 10 THEN 1
              ELSE 2
            END
          ) = 0 THEN 10
          WHEN ABS(
            CASE p.bucket
              WHEN '0-5' THEN 0
              WHEN '6-10' THEN 1
              ELSE 2
            END
            -
            CASE
              WHEN actual.runs <= 5 THEN 0
              WHEN actual.runs <= 10 THEN 1
              ELSE 2
            END
          ) = 1 THEN 3
          ELSE 0
        END
        FROM actual
        WHERE p.match_id = $1
          AND p.innings_number = $3
          AND p.over_number = $4
      `, [matchId, innings.id, innings.innings_number, overNumber]);
    }

    await client.query("COMMIT");

    const savedBall = ball.rows[0];
    broadcastBall({
      ...savedBall,
      innings_number: Number(innings.innings_number),
      batting_team: innings.batting_team,
      bowling_team: innings.bowling_team,
      striker_id: striker,
      non_striker_id: nonStriker,
      current_bowler_id: currentBowler
    });

    queueAIWork("Ball commentary", () => generateBallCommentary(savedBall));

    if (delivery.wicket) {
      void notifyWicket(savedBall).catch(error => {
        console.error("Wicket notification failed:", error.message);
      });
    }

    if (completedInnings) {
      queueAIWork(
        "Innings summary",
        () => generateInningsSummary(completedInnings)
      );
    }

    return savedBall;

  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}