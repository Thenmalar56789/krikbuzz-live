import pool from "../config/database.js";
import {
  generateCommentary,
  selectSummaryFacts
} from "./ai.service.js";
import { broadcastCommentary, broadcastInningsSummary } from "../websocket/hub.js";

export async function generateBallCommentary(ball, dependencies = {}) {
  const database = dependencies.pool || pool;
  const generate = dependencies.generateCommentary || generateCommentary;
  const broadcast = dependencies.broadcastCommentary || broadcastCommentary;
  const result = await database.query(`
    SELECT b.*, i.innings_number,
      batter.name AS batter_name,
      bowler.name AS bowler_name
    FROM balls b
    JOIN innings i ON i.id = b.innings_id
    LEFT JOIN players batter ON batter.id = b.batter_id
    LEFT JOIN players bowler ON bowler.id = b.bowler_id
    WHERE b.match_id = $1 AND b.seq = $2
  `, [ball.match_id, ball.seq]);

  if (!result.rowCount) {
    throw new Error("Stored delivery not found for commentary");
  }

  const delivery = result.rows[0];
  const commentary = await generate({
    innings: Number(delivery.innings_number),
    over: Number(delivery.over_number),
    ball: Number(delivery.ball_number),
    batter: delivery.batter_name,
    bowler: delivery.bowler_name,
    batterRuns: Number(delivery.runs_batter),
    extras: Number(delivery.extras),
    totalRuns: Number(delivery.total_runs),
    extraType: delivery.extra_type,
    wicket: delivery.wicket,
    wicketType: delivery.wicket_type,
    legal: delivery.is_legal
  });

  const update = await database.query(`
    UPDATE balls
    SET commentary = $3
    WHERE match_id = $1 AND seq = $2
    RETURNING seq
  `, [
    ball.match_id,
    ball.seq,
    commentary
  ]);

  if (!update.rowCount) {
    throw new Error("Stored delivery disappeared before commentary was saved");
  }

  broadcast({
    match_id: ball.match_id,
    seq: Number(ball.seq),
    commentary
  });
}

export async function generateInningsSummary(innings, dependencies = {}) {
  const database = dependencies.pool || pool;
  const selectFacts = dependencies.selectSummaryFacts || selectSummaryFacts;
  const broadcast = dependencies.broadcastInningsSummary || broadcastInningsSummary;
  const batters = await database.query(`
    SELECT p.name,
      COALESCE(SUM(b.runs_batter), 0)::integer AS runs
    FROM balls b
    JOIN players p ON p.id = b.batter_id
    WHERE b.innings_id = $1
    GROUP BY p.id, p.name
    ORDER BY runs DESC, p.name
    LIMIT 1
  `, [innings.id]);

  const bowlers = await database.query(`
    SELECT p.name,
      COUNT(*) FILTER (WHERE b.wicket)::integer AS wickets
    FROM balls b
    JOIN players p ON p.id = b.bowler_id
    WHERE b.innings_id = $1
    GROUP BY p.id, p.name
    ORDER BY wickets DESC, p.name
    LIMIT 1
  `, [innings.id]);

  const overs = `${Math.floor(Number(innings.legal_balls) / 6)}.${Number(innings.legal_balls) % 6}`;
  const facts = [
    {
      id: "innings_score",
      text: `${innings.batting_team} finished on ${innings.total_runs}/${innings.wickets}.`
    },
    {
      id: "innings_overs",
      text: `The innings lasted ${overs} overs (${innings.legal_balls} legal balls).`
    },
    {
      id: "innings_wickets",
      text: `${innings.wickets} wickets fell in the innings.`
    }
  ];

  if (batters.rowCount) {
    facts.push({
      id: "top_batter",
      text: `${batters.rows[0].name} top-scored with ${batters.rows[0].runs} runs.`
    });
  }

  if (bowlers.rowCount) {
    facts.push({
      id: "top_bowler",
      text: `${bowlers.rows[0].name} took ${bowlers.rows[0].wickets} wickets.`
    });
  }

  const selection = await selectFacts(facts);
  const factById = new Map(facts.map(fact => [fact.id, fact.text]));

  if (
    !Array.isArray(selection?.fact_ids) ||
    selection.fact_ids.length !== 3 ||
    new Set(selection.fact_ids).size !== 3 ||
    selection.fact_ids.some(id => !factById.has(id))
  ) {
    throw new Error("AI returned invalid innings summary selections");
  }

  const highlights = selection.fact_ids.map(id => factById.get(id));

  await database.query(`
    INSERT INTO innings_summaries (match_id, innings_number, highlights)
    VALUES ($1,$2,$3::jsonb)
    ON CONFLICT (match_id, innings_number)
    DO UPDATE SET highlights = EXCLUDED.highlights, created_at = NOW()
  `, [innings.match_id, innings.innings_number, JSON.stringify(highlights)]);

  broadcast({
    match_id: innings.match_id,
    innings_number: Number(innings.innings_number),
    highlights
  });
}
