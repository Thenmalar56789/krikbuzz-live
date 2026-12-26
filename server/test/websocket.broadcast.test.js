import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";

import {
  generateBallCommentary,
  generateInningsSummary
} from "../src/services/commentary.service.js";
import {
  addClient,
  broadcastRemoteEvent,
  removeClient
} from "../src/websocket/hub.js";

test("commentary and innings summaries persist and are delivered over WebSocket", async () => {
  const server = createServer();
  const webSocketServer = new WebSocketServer({ server });
  let hubClient;

  webSocketServer.on("connection", socket => {
    hubClient = addClient("ws-test", socket);
    hubClient.replaying = false;
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  await once(client, "open");

  async function readEvent() {
    const [raw] = await once(client, "message");
    return JSON.parse(raw.toString());
  }

  try {
    const commentaryUpdates = [];
    const commentaryPool = {
      async query(sql, values) {
        if (sql.includes("SELECT b.*")) {
          return {
            rowCount: 1,
            rows: [{
              innings_number: 1,
              over_number: 3,
              ball_number: 2,
              batter_name: "Batter A",
              bowler_name: "Bowler B",
              runs_batter: 4,
              extras: 0,
              total_runs: 4,
              extra_type: null,
              wicket: false,
              wicket_type: null,
              is_legal: true
            }]
          };
        }
        if (sql.includes("UPDATE balls")) {
          commentaryUpdates.push(values);
          return { rowCount: 1, rows: [{ seq: values[1] }] };
        }
        throw new Error("Unexpected commentary test query");
      }
    };
    const commentaryPromise = readEvent();
    await generateBallCommentary(
      { match_id: "ws-test", seq: 17 },
      {
        pool: commentaryPool,
        generateCommentary: async delivery => {
          assert.equal(delivery.batter, "Batter A");
          assert.equal(delivery.totalRuns, 4);
          return "A well-timed drive.";
        }
      }
    );
    const commentaryEvent = await commentaryPromise;
    assert.deepEqual(commentaryUpdates[0], ["ws-test", 17, "A well-timed drive."]);
    assert.deepEqual(commentaryEvent, {
      type: "commentary",
      match_id: "ws-test",
      seq: 17,
      commentary: "A well-timed drive."
    });

    let savedHighlights;
    const summaryPool = {
      async query(sql, values) {
        if (sql.includes("SUM(b.runs_batter)")) {
          return { rowCount: 1, rows: [{ name: "Batter A", runs: 42 }] };
        }
        if (sql.includes("COUNT(*) FILTER (WHERE b.wicket)")) {
          return { rowCount: 1, rows: [{ name: "Bowler B", wickets: 2 }] };
        }
        if (sql.includes("INSERT INTO innings_summaries")) {
          savedHighlights = JSON.parse(values[2]);
          return { rowCount: 1, rows: [] };
        }
        throw new Error("Unexpected innings-summary test query");
      }
    };
    const summaryPromise = readEvent();
    await generateInningsSummary(
      {
        id: "innings-test",
        match_id: "ws-test",
        innings_number: 2,
        batting_team: "Team A",
        total_runs: 95,
        wickets: 4,
        legal_balls: 120
      },
      {
        pool: summaryPool,
        selectSummaryFacts: async facts => {
          assert.equal(facts.length, 5);
          return {
            fact_ids: ["innings_score", "top_batter", "top_bowler"]
          };
        }
      }
    );
    const summaryEvent = await summaryPromise;
    assert.deepEqual(savedHighlights, [
      "Team A finished on 95/4.",
      "Batter A top-scored with 42 runs.",
      "Bowler B took 2 wickets."
    ]);
    assert.deepEqual(summaryEvent, {
      type: "innings_summary",
      match_id: "ws-test",
      innings_number: 2,
      highlights: savedHighlights
    });

    const remotePromise = readEvent();
    broadcastRemoteEvent({
      type: "ball",
      match_id: "ws-test",
      seq: 18,
      total_runs: 1
    });
    assert.deepEqual(await remotePromise, {
      type: "ball",
      match_id: "ws-test",
      seq: 18,
      total_runs: 1
    });

    await assert.rejects(
      () => generateInningsSummary(
        {
          id: "innings-test",
          match_id: "ws-test",
          innings_number: 2,
          batting_team: "Team A",
          total_runs: 95,
          wickets: 4,
          legal_balls: 120
        },
        {
          pool: summaryPool,
          selectSummaryFacts: async () => null
        }
      ),
      /invalid innings summary selections/i
    );
  } finally {
    if (hubClient) removeClient("ws-test", hubClient);
    client.close();
    webSocketServer.close();
    server.close();
    await once(server, "close");
  }
});
