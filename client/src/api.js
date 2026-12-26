const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const TOKEN_KEY = "krikbuzz.token";

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY);
}

function storeSession(payload) {
  localStorage.setItem(TOKEN_KEY, payload.token);
  localStorage.setItem("krikbuzz.user", JSON.stringify(payload.user));
  return payload.user;
}

export function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem("krikbuzz.user") || "null");
  } catch {
    localStorage.removeItem("krikbuzz.user");
    return null;
  }
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem("krikbuzz.user");
}

async function request(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = getStoredToken();

  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch (error) {
    throw new ApiError(error.message || "The server could not be reached", 0);
  }

  let payload = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    payload = await response.json();
  }

  if (!response.ok) {
    throw new ApiError(
      payload?.error || `Request failed (${response.status})`,
      response.status
    );
  }

  return payload;
}

export async function signup(credentials) {
  const result = await request("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(credentials)
  });
  return storeSession(result);
}

export async function login(credentials) {
  const result = await request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(credentials)
  });
  return storeSession(result);
}

export function getMatches() {
  return request("/api/matches");
}

export function getBalls(matchId, since = 0) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`);
}

export function getScorecard(matchId) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/scorecard`);
}

export function getPredictions(matchId) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/predictions`);
}

export function submitPrediction(matchId, prediction) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: "POST",
    body: JSON.stringify(prediction)
  });
}

export function getLeaderboard(matchId) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
}

export function getChatMessages(matchId) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/chat`);
}

export function sendChatMessage(matchId, text) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: "POST",
    body: JSON.stringify({ text })
  });
}

export function askMatch(matchId, question) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
    method: "POST",
    body: JSON.stringify({ question })
  });
}

export function getCommentary(matchId, since = 0) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/commentary?since=${since}`);
}

export function getInningsSummaries(matchId) {
  return request(`/api/matches/${encodeURIComponent(matchId)}/innings-summaries`);
}

export function getVapidPublicKey() {
  return request("/api/push/vapid-public-key");
}

export function savePushSubscription(subscription) {
  return request("/api/push/subscriptions", {
    method: "POST",
    body: JSON.stringify({ subscription })
  });
}

export function openMatchSocket(matchId, since) {
  const base = API_BASE || window.location.origin;
  const url = new URL("/ws", base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("matchId", matchId);
  url.searchParams.set("since", String(since));
  return new WebSocket(url);
}
