import { WebSocketServer } from "ws";
import pool from "../config/database.js";

import {
  addClient,
  removeClient,
  sendBall
} from "./hub.js";

function parseRequestUrl(request) {
  try {
    return new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
  } catch {
    return null;
  }
}

export function initializeWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const url = parseRequestUrl(request);

    if (!url || url.pathname !== "/ws") {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, ws => {
      wss.emit("connection", ws, request);
    });
  });

  wss.on("connection", async (ws, request) => {
    const url = parseRequestUrl(request);
    if (!url) {
      ws.close(1008, "Invalid request URL");
      return;
    }

    const matchId = url.searchParams.get("matchId");
    const since = Number(url.searchParams.get("since") || 0);

    if (!matchId || !Number.isSafeInteger(since) || since < 0) {
      ws.close(1008, "Invalid parameters");
      return;
    }

    const client = addClient(matchId, ws);

    ws.on("close", () => removeClient(matchId, client));
    ws.on("error", () => removeClient(matchId, client));

    try {
      const result = await pool.query(
        `SELECT b.*, i.innings_number, i.batting_team, i.bowling_team
         FROM balls b
         JOIN innings i ON i.id = b.innings_id
         WHERE b.match_id = $1 AND b.seq > $2
         ORDER BY b.seq ASC`,
        [matchId, since]
      );

      if (ws.readyState !== 1) return;

      ws.send(JSON.stringify({
        type: "connected",
        matchId,
        since
      }));

      // Merge historical and live deliveries.
      const ordered = new Map();

      for (const ball of result.rows) {
        ordered.set(Number(ball.seq), ball);
      }

      for (const [seq, ball] of client.pending) {
        ordered.set(seq, ball);
      }

      [...ordered.values()]
        .sort((a, b) => Number(a.seq) - Number(b.seq))
        .forEach(ball => sendBall(client, ball));

      client.pending.clear();
      client.replaying = false;

    } catch (error) {
      console.error("Replay failed:", error.message);
      ws.close(1011, "Replay failed");
      removeClient(matchId, client);
    }
  });

  console.log("WebSocket server initialized");

  return wss;
}