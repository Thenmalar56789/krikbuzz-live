import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import express from "express";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";

import { createChatMessageHandler } from "../src/routes/matches.routes.js";
import { createChatMessage } from "../src/services/fan.service.js";
import { addClient, removeClient } from "../src/websocket/hub.js";

function createDatabase() {
  const messages = [];

  return {
    messages,
    async connect() {
      return {
        async query(sql) {
          if (sql.includes("SELECT COUNT(*)")) {
            return { rows: [{ count: 0 }], rowCount: 1 };
          }
          return { rows: [], rowCount: 1 };
        },
        release() {}
      };
    },
    async query(sql, values) {
      if (sql.includes("SELECT id FROM matches")) {
        return { rows: [{ id: values[0] }], rowCount: values[0] === "missing-match" ? 0 : 1 };
      }

      if (sql.includes("SELECT name FROM users")) {
        return { rows: [{ name: "Test Fan" }], rowCount: 1 };
      }

      if (sql.includes("INSERT INTO chat_messages")) {
        const [matchId, userId, text] = values;
        const message = {
          id: "chat-test",
          match_id: matchId,
          user_id: userId,
          text,
          created_at: "2026-12-25T00:00:00.000Z"
        };
        messages.push(message);
        return { rows: [message], rowCount: 1 };
      }

      throw new Error("Unexpected chat test database query");
    }
  };
}

async function startChatHarness(moderate) {
  const matchId = "chat-test-match";
  const database = createDatabase();
  const app = express();
  app.use(express.json());
  app.post(
    "/matches/:id/chat",
    (req, res, next) => {
      req.user = { id: "test-fan" };
      next();
    },
    createChatMessageHandler((...args) =>
      createChatMessage(...args, { database, moderate })
    )
  );

  const server = createServer(app);
  const webSocketServer = new WebSocketServer({ server });
  let hubClient;
  webSocketServer.on("connection", socket => {
    hubClient = addClient(matchId, socket);
    hubClient.replaying = false;
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  await once(socket, "open");

  return {
    database,
    socket,
    url: `http://127.0.0.1:${port}/matches/${matchId}/chat`,
    async close() {
      if (hubClient) removeClient(matchId, hubClient);
      const socketClosed = once(socket, "close");
      socket.close();
      await socketClosed;
      await new Promise(resolve => webSocketServer.close(resolve));
      const serverClosed = once(server, "close");
      server.close();
      await serverClosed;
    }
  };
}

async function postChat(url) {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "Great shot!" })
  });
}

test("synthetic moderation rejection maps to HTTP 422 and does not persist", async () => {
  const harness = await startChatHarness(
    async () => ({ abusive: true, reason: "synthetic test result" })
  );
  const events = [];
  harness.socket.on("message", raw => events.push(JSON.parse(raw.toString())));

  try {
    const response = await postChat(harness.url);
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), {
      error: "Message was rejected by moderation"
    });
    assert.equal(harness.database.messages.length, 0);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(events.length, 0);
  } finally {
    await harness.close();
  }
});

test("approved chat persists and is delivered to a WebSocket client", async () => {
  const harness = await startChatHarness(
    async () => ({ abusive: false, reason: "" })
  );

  try {
    const incoming = once(harness.socket, "message");
    const response = await postChat(harness.url);
    assert.equal(response.status, 201);
    const { message } = await response.json();
    const [raw] = await incoming;
    const event = JSON.parse(raw.toString());

    assert.equal(harness.database.messages.length, 1);
    assert.equal(event.type, "chat");
    assert.equal(event.id, message.id);
    assert.equal(event.text, "Great shot!");
    assert.equal(event.user_name, "Test Fan");
  } finally {
    await harness.close();
  }
});

test("chat enforces 5 attempts per 10s rate limit with HTTP 429", async () => {
  let attempts = 0;
  const database = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes("SELECT COUNT(*)")) {
            return { rows: [{ count: attempts }], rowCount: 1 };
          }
          if (sql.includes("INSERT INTO fan_chat_attempts")) {
            attempts++;
          }
          return { rows: [], rowCount: 1 };
        },
        release() {}
      };
    },
    async query(sql, values) {
      if (sql.includes("SELECT id FROM matches")) {
        return { rows: [{ id: values[0] }], rowCount: 1 };
      }
      if (sql.includes("SELECT name FROM users")) {
        return { rows: [{ name: "Rate Fan" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO chat_messages")) {
        return {
          rows: [{
            id: `msg-${attempts}`,
            match_id: values[0],
            user_id: values[1],
            text: values[2],
            created_at: "2026-12-25T00:00:00.000Z"
          }],
          rowCount: 1
        };
      }
      throw new Error("Unexpected query");
    }
  };

  for (let i = 0; i < 5; i++) {
    const result = await createChatMessage("demo", "user-1", { text: `hi ${i}` }, {
      database,
      moderate: async () => ({ abusive: false, reason: "" }),
      broadcast: () => {}
    });
    assert.equal(result.text, `hi ${i}`);
  }

  await assert.rejects(
    () => createChatMessage("demo", "user-1", { text: "sixth" }, {
      database,
      moderate: async () => ({ abusive: false, reason: "" }),
      broadcast: () => {}
    }),
    error => error.status === 429 && /rate limit/i.test(error.message)
  );
});

test("chat fails closed with HTTP 503 when moderation service errors", async () => {
  const { AIServiceError } = await import("../src/services/ai.service.js");
  const harness = await startChatHarness(
    async () => {
      throw new AIServiceError("AI service is not configured");
    }
  );

  try {
    const response = await postChat(harness.url);
    assert.equal(response.status, 503);
    assert.equal(harness.database.messages.length, 0);
  } finally {
    await harness.close();
  }
});

test("chat rejects unknown match with HTTP 404 before moderation", async () => {
  let moderated = false;
  const database = {
    async query(sql) {
      if (sql.includes("SELECT id FROM matches")) {
        return { rows: [], rowCount: 0 };
      }
      throw new Error("Should not reach further queries");
    }
  };

  await assert.rejects(
    () => createChatMessage("unknown-match", "user-1", { text: "hello" }, {
      database,
      moderate: async () => {
        moderated = true;
        return { abusive: false, reason: "" };
      },
      broadcast: () => {}
    }),
    error => error.status === 404
  );
  assert.equal(moderated, false);
});
