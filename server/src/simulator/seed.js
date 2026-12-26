import pool from "../config/database.js";

const teams = [
  {
    name: "Chennai Kings",
    players: [
      "Arjun Sharma", "Vikram Rao", "Rahul Menon",
      "Aditya Kumar", "Karan Patel", "Dev Singh",
      "Rohan Das", "Sanjay Nair", "Aman Verma",
      "Ishan Roy", "Nikhil Joshi"
    ]
  },
  {
    name: "Mumbai Titans",
    players: [
      "Kabir Khan", "Aryan Mehta", "Rishabh Jain",
      "Varun Iyer", "Manav Shah", "Yash Gupta",
      "Siddharth Bose", "Akash Reddy", "Pranav Pillai",
      "Harsh Malhotra", "Dhruv Sinha"
    ]
  }
];

async function reconcilePlayerStatistics(client, matchId) {
  await client.query(`
    WITH batting AS (
      SELECT batter_id AS player_id,
        COALESCE(SUM(runs_batter), 0)::integer AS runs_scored,
        COUNT(*) FILTER (
          WHERE is_legal OR extra_type = 'no_ball'
        )::integer AS balls_faced,
        COUNT(*) FILTER (WHERE runs_batter = 4)::integer AS fours,
        COUNT(*) FILTER (WHERE runs_batter = 6)::integer AS sixes
      FROM balls
      WHERE match_id = $1
      GROUP BY batter_id
    ),
    bowling AS (
      SELECT bowler_id AS player_id,
        COALESCE(SUM(total_runs), 0)::integer AS runs_conceded,
        COUNT(*) FILTER (WHERE wicket)::integer AS wickets_taken,
        COUNT(*) FILTER (WHERE is_legal)::integer AS legal_balls
      FROM balls
      WHERE match_id = $1
      GROUP BY bowler_id
    ),
    statistics AS (
      SELECT p.id,
        COALESCE(batting.runs_scored, 0) AS runs_scored,
        COALESCE(batting.balls_faced, 0) AS balls_faced,
        COALESCE(batting.fours, 0) AS fours,
        COALESCE(batting.sixes, 0) AS sixes,
        COALESCE(bowling.runs_conceded, 0) AS runs_conceded,
        COALESCE(bowling.wickets_taken, 0) AS wickets_taken,
        COALESCE(bowling.legal_balls, 0) AS legal_balls
      FROM players p
      LEFT JOIN batting ON batting.player_id = p.id
      LEFT JOIN bowling ON bowling.player_id = p.id
      WHERE p.match_id = $1
    )
    UPDATE players p
    SET runs_scored = statistics.runs_scored,
        balls_faced = statistics.balls_faced,
        fours = statistics.fours,
        sixes = statistics.sixes,
        runs_conceded = statistics.runs_conceded,
        wickets_taken = statistics.wickets_taken,
        overs_bowled = (statistics.legal_balls / 6)::numeric
          + (statistics.legal_balls % 6)::numeric / 10
    FROM statistics
    WHERE p.id = statistics.id
  `, [matchId]);
}

export async function seedDemoMatch() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(`
      INSERT INTO matches (id, team_a, team_b, status, overs_limit)
      VALUES ('demo', $1, $2, 'live', 20)
      ON CONFLICT (id) DO NOTHING
    `, [teams[0].name, teams[1].name]);

    await client.query(
      "SELECT id FROM matches WHERE id = 'demo' FOR UPDATE"
    );

    const existing = await client.query(
      "SELECT id FROM innings WHERE match_id = 'demo'"
    );

    if (existing.rowCount > 0) {
      await reconcilePlayerStatistics(client, "demo");
      await client.query("COMMIT");
      return;
    }

    const playerIds = [[], []];

    for (let t = 0; t < 2; t++) {
      for (let i = 0; i < 11; i++) {
        const result = await client.query(`
          INSERT INTO players
          (match_id, name, team, role, batting_order)
          VALUES ('demo', $1, $2, $3, $4)
          RETURNING id
        `, [
          teams[t].players[i],
          teams[t].name,
          i < 6 ? "batter" : "bowler",
          i + 1
        ]);

        playerIds[t].push(result.rows[0].id);
      }
    }

    await client.query(`
      INSERT INTO innings
      (match_id, innings_number, batting_team, bowling_team,
       striker_id, non_striker_id, current_bowler_id)
      VALUES ('demo', 1, $1, $2, $3, $4, $5)
    `, [
      teams[0].name,
      teams[1].name,
      playerIds[0][0],
      playerIds[0][1],
      playerIds[1][6]
    ]);

    await reconcilePlayerStatistics(client, "demo");

    await client.query("COMMIT");

    console.log("Demo cricket match initialized!");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}