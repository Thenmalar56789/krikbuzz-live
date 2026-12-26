import { publishRealtimeEvent } from "./redis-pubsub.js";

const clients = new Map();

export function addClient(matchId, ws) {
  if (!clients.has(matchId)) {
    clients.set(matchId, new Set());
  }

  const client = {
    ws,
    replaying: true,
    pending: new Map()
  };

  clients.get(matchId).add(client);
  return client;
}

export function removeClient(matchId, client) {
  const connections = clients.get(matchId);
  connections?.delete(client);

  if (connections?.size === 0) clients.delete(matchId);
}

function sendEvent(client, event) {
  if (client.ws.readyState !== 1) return;

  const payload = event.type === "ball"
    ? { ...event, seq: Number(event.seq) }
    : event;

  try {
    client.ws.send(JSON.stringify(payload));
  } catch (error) {
    console.error("WebSocket delivery failed:", error.message);
    removeClient(event.match_id, client);
  }
}

export function sendBall(client, ball) {
  sendEvent(client, { type: "ball", ...ball });
}

function broadcastLocal(event) {
  const connections = clients.get(event.match_id);

  if (!connections) return;

  for (const client of connections) {
    if (client.replaying && event.type === "ball") {
      client.pending.set(Number(event.seq), event);
    } else {
      sendEvent(client, event);
    }
  }
}

function broadcast(event) {
  broadcastLocal(event);
  void publishRealtimeEvent(event);
}

export function broadcastBall(ball) {
  broadcast({ type: "ball", ...ball, seq: Number(ball.seq) });
}

export function broadcastChat(message) {
  broadcast({ type: "chat", ...message });
}

export function broadcastCommentary(commentary) {
  broadcast({ type: "commentary", ...commentary });
}

export function broadcastInningsSummary(summary) {
  broadcast({ type: "innings_summary", ...summary });
}

export function broadcastRemoteEvent(event) {
  broadcastLocal(event);
}