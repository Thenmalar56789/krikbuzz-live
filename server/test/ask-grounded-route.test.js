import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import express from "express";
import test from "node:test";

import { createAskHandler } from "../src/routes/matches.routes.js";
import { answerMatchQuestion } from "../src/services/fan.service.js";

function createDatabase() {
  return {
    async query(sql) {
      if (sql.includes("SELECT id FROM matches")) {
        return { rowCount: 1, rows: [{ id: "ask-test" }] };
      }

      if (sql.includes("FROM innings i")) {
        return {
          rowCount: 1,
          rows: [{
            batting_team: "Mumbai Titans",
            total_runs: 96,
            wickets: 4,
            legal_balls: 75,
            striker_name: "Player A",
            non_striker_name: "Player B"
          }]
        };
      }

      if (sql.includes("FROM players p")) {
        return {
          rowCount: 3,
          rows: [
            { name: "Arjun Sharma", runs: 42 },
            { name: "Vikram Rao", runs: 18 },
            { name: "Rohit Sharma", runs: 7 }
          ]
        };
      }

      throw new Error("Unexpected Ask test database query");
    }
  };
}

test("Ask route returns grounded match facts and refuses unavailable statistics", async () => {
  const database = createDatabase();
  const app = express();
  app.use(express.json());
  app.post(
    "/api/matches/:id/ask",
    createAskHandler((...args) =>
      answerMatchQuestion(...args, { database })
    )
  );

  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const questions = [
    ["Who is batting?", "Currently batting: Player A and Player B."],
    ["What is the current score?", "Mumbai Titans are 96/4 after 12.3 overs."],
    ["score?", "Mumbai Titans are 96/4 after 12.3 overs."],
    ["How many wickets have fallen?", "4 wickets have fallen."],
    ["wickets?", "4 wickets have fallen."],
    ["What is the run rate?", "The run rate is 7.68 runs per over."],
    ["What's the CRR?", "The run rate is 7.68 runs per over."],
    ["Arjun Sharma runs?", "Arjun Sharma has scored 42 runs in this match."],
    ["How many runs did Arjun Sharma", "Arjun Sharma has scored 42 runs in this match."],
    ["How many runs has Vikram scored?", "Vikram Rao has scored 18 runs in this match."],
    ["How many runs has Sharma scored?", "That information is unavailable in the stored match data."],
    [
      "What was the average speed of the ball?",
      "That information is unavailable in the stored match data."
    ]
  ];

  try {
    for (const [question, answer] of questions) {
      const response = await fetch(
        `http://127.0.0.1:${port}/api/matches/ask-test/ask`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ question })
        }
      );

      assert.equal(response.status, 200, question);
      assert.deepEqual(await response.json(), { answer }, question);
    }
  } finally {
    const closed = once(server, "close");
    server.close();
    await closed;
  }
});
