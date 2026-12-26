import pool from "../config/database.js";
import { ServiceError } from "./service-error.js";

export async function getScorecard(matchId) {
  const matchResult = await pool.query(
    "SELECT id, team_a, team_b, status, overs_limit FROM matches WHERE id = $1",
    [matchId]
  );

  if (!matchResult.rowCount) throw new ServiceError(404, "Match not found");

  const inningsResult = await pool.query(`
    SELECT * FROM innings
    WHERE match_id = $1
    ORDER BY innings_number ASC
  `, [matchId]);
  const inningRows = inningsResult.rows;

  const [battingResult, bowlingResult, extrasResult, fallOfWicketsResult] =
    await Promise.all([
      pool.query(`
        SELECT i.id AS innings_id, p.id, p.name, p.batting_order,
          COALESCE(SUM(b.runs_batter), 0)::integer AS runs,
          COUNT(*) FILTER (
            WHERE b.is_legal OR b.extra_type = 'no_ball'
          )::integer AS balls_faced,
          COUNT(*) FILTER (WHERE b.runs_batter = 4)::integer AS fours,
          COUNT(*) FILTER (WHERE b.runs_batter = 6)::integer AS sixes,
          COUNT(*) FILTER (WHERE b.wicket)::integer AS dismissals
        FROM innings i
        JOIN players p
          ON p.match_id = i.match_id AND p.team = i.batting_team
        LEFT JOIN balls b
          ON b.innings_id = i.id AND b.batter_id = p.id
        WHERE i.match_id = $1
        GROUP BY i.id, i.innings_number, p.id, p.name, p.batting_order
        ORDER BY i.innings_number, p.batting_order
      `, [matchId]),
      pool.query(`
        SELECT i.id AS innings_id, p.id, p.name, p.batting_order,
          COUNT(*) FILTER (WHERE b.is_legal)::integer AS legal_balls,
          COALESCE(SUM(b.total_runs), 0)::integer AS runs_conceded,
          COUNT(*) FILTER (WHERE b.wicket)::integer AS wickets,
          COUNT(*) FILTER (WHERE b.extra_type = 'wide')::integer AS wides,
          COUNT(*) FILTER (WHERE b.extra_type = 'no_ball')::integer AS no_balls
        FROM innings i
        JOIN players p
          ON p.match_id = i.match_id AND p.team = i.bowling_team
        LEFT JOIN balls b
          ON b.innings_id = i.id AND b.bowler_id = p.id
        WHERE i.match_id = $1
        GROUP BY i.id, i.innings_number, p.id, p.name, p.batting_order
        ORDER BY i.innings_number, p.batting_order
      `, [matchId]),
      pool.query(`
        SELECT b.innings_id, b.extra_type, SUM(b.extras)::integer AS runs
        FROM balls b
        JOIN innings i ON i.id = b.innings_id
        WHERE i.match_id = $1 AND b.extras > 0
        GROUP BY b.innings_id, b.extra_type
        ORDER BY b.innings_id, b.extra_type
      `, [matchId]),
      pool.query(`
        SELECT innings_id, seq, total_runs, wickets
        FROM (
          SELECT b.innings_id, b.seq, b.wicket,
            SUM(b.total_runs) OVER (
              PARTITION BY b.innings_id ORDER BY b.seq
            )::integer AS total_runs,
            SUM(CASE WHEN b.wicket THEN 1 ELSE 0 END) OVER (
              PARTITION BY b.innings_id ORDER BY b.seq
            )::integer AS wickets
          FROM balls b
          JOIN innings i ON i.id = b.innings_id
          WHERE i.match_id = $1
        ) events
        WHERE wicket
        ORDER BY innings_id, seq
      `, [matchId])
    ]);

  const battingByInnings = new Map();
  for (const row of battingResult.rows) {
    const key = String(row.innings_id);
    const players = battingByInnings.get(key) || [];
    players.push({
      playerId: row.id,
      name: row.name,
      battingOrder: row.batting_order,
      runs: Number(row.runs),
      balls: Number(row.balls_faced),
      fours: Number(row.fours),
      sixes: Number(row.sixes),
      dismissals: Number(row.dismissals)
    });
    battingByInnings.set(key, players);
  }

  const bowlingByInnings = new Map();
  for (const row of bowlingResult.rows) {
    const key = String(row.innings_id);
    const players = bowlingByInnings.get(key) || [];
    const legalBalls = Number(row.legal_balls);

    players.push({
      playerId: row.id,
      name: row.name,
      bowlingOrder: row.batting_order,
      legalBalls,
      overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
      runs: Number(row.runs_conceded),
      wickets: Number(row.wickets),
      wides: Number(row.wides),
      noBalls: Number(row.no_balls),
      economy: legalBalls
        ? Number((Number(row.runs_conceded) / (legalBalls / 6)).toFixed(2))
        : 0
    });
    bowlingByInnings.set(key, players);
  }

  const extrasByInnings = new Map();
  for (const row of extrasResult.rows) {
    const key = String(row.innings_id);
    const extras = extrasByInnings.get(key) || [];
    extras.push({ type: row.extra_type, runs: Number(row.runs) });
    extrasByInnings.set(key, extras);
  }

  const wicketsByInnings = new Map();
  for (const row of fallOfWicketsResult.rows) {
    const key = String(row.innings_id);
    const wickets = wicketsByInnings.get(key) || [];
    wickets.push({
      seq: Number(row.seq),
      score: Number(row.total_runs),
      wicket: Number(row.wickets)
    });
    wicketsByInnings.set(key, wickets);
  }

  return {
    match: matchResult.rows[0],
    innings: inningRows.map(inning => {
      const key = String(inning.id);
      const extrasByType = extrasByInnings.get(key) || [];
      const legalBalls = Number(inning.legal_balls);

      return {
        inningsId: inning.id,
        inningsNumber: Number(inning.innings_number),
        battingTeam: inning.batting_team,
        bowlingTeam: inning.bowling_team,
        status: inning.status,
        totalRuns: Number(inning.total_runs),
        wickets: Number(inning.wickets),
        legalBalls,
        strikerId: inning.striker_id,
        nonStrikerId: inning.non_striker_id,
        currentBowlerId: inning.current_bowler_id,
        overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
        extras: extrasByType.reduce((sum, row) => sum + row.runs, 0),
        extrasByType,
        batting: battingByInnings.get(key) || [],
        bowling: bowlingByInnings.get(key) || [],
        fallOfWickets: wicketsByInnings.get(key) || []
      };
    })
  };
}
