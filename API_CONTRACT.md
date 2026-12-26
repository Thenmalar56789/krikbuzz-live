# Krikbuzz Live API Contract

## Base URL and authentication

The API base path is `/api`. JSON request bodies use `Content-Type: application/json`.

Authenticated endpoints use:

```http
Authorization: Bearer <token>
```

Signup creates a `fan` account. There is no public role-elevation endpoint. The simulation endpoint requires an `admin` token.

## Health

### `GET /api/health`

No authentication.

Returns HTTP `200` only when PostgreSQL is reachable:

```json
{ "status": "ok" }
```

Database unavailable:

```json
{ "status": "unavailable" }
```

The unavailable response uses HTTP `503`.

## Authentication

### `POST /api/auth/signup`

Request:

```json
{
  "name": "Fan",
  "email": "fan@example.com",
  "password": "password123"
}
```

Success: HTTP `201`.

```json
{
  "token": "JWT_TOKEN",
  "user": {
    "id": "uuid",
    "name": "Fan",
    "email": "fan@example.com",
    "role": "fan"
  }
}
```

Known errors: `400` invalid fields, `409` email already registered, `500` signup failure. Error body: `{ "error": "..." }`.

### `POST /api/auth/login`

Request:

```json
{
  "email": "fan@example.com",
  "password": "password123"
}
```

Success: HTTP `200`, same `{ "token": "...", "user": { "id", "name", "email", "role" } }` structure as signup. Known errors: `400` missing/invalid field types, `401` invalid credentials, `500` login failure. Error body: `{ "error": "..." }`.

## Matches and scorecard

### `GET /api/matches`

No authentication. Returns a JSON array of match rows. Current rows include the match columns and `runs`, `wickets`, and `legal_balls` aliases for the active innings.

### `GET /api/matches/:id/balls?since=<seq>`

No authentication. `since` is a non-negative safe integer; omitted means `0`.

```json
{ "balls": [] }
```

Returns stored ball rows with `seq > since`, ordered by ascending sequence. Invalid cursor: HTTP `400`, `{ "error": "Invalid sequence number" }`.

### `GET /api/matches/:id/scorecard`

No authentication. Returns `{ "match": {...}, "innings": [...] }`. Each innings contains its number, batting/bowling teams, status, totals, legal-ball-derived overs, extras and extras by type, batting rows, bowling rows, current batter/bowler IDs, and fall-of-wicket rows. A missing match returns HTTP `404`, `{ "error": "Match not found" }`.

### `GET /api/matches/:id/commentary?since=<seq>`

No authentication. Returns `{ "commentary": [...] }`, ordered by ball sequence. `since` is a non-negative safe integer, default `0`.

### `GET /api/matches/:id/innings-summaries`

No authentication. Returns `{ "summaries": [...] }`; each summary contains `match_id`, `innings_number`, three `highlights`, and `created_at`.

## WebSocket

### `/ws?matchId=<id>&since=<seq>`

No authentication. Query `since` is a non-negative safe integer.

The server first sends:

```json
{ "type": "connected", "matchId": "demo", "since": 0 }
```

Every ball is sent as a database ball row with `type: "ball"` and integer `seq`. Ball sequence is increasing per match. Stored balls newer than `since` are replayed in ascending sequence before buffered live ball events. Additional live event types are:

- Chat: `{ "type": "chat", "id": 1, "match_id": "demo", "user_id": "...", "user_name": "...", "text": "...", "created_at": "..." }`
- Commentary: `{ "type": "commentary", "match_id": "demo", "seq": 1, "commentary": "..." }`
- Innings summary: `{ "type": "innings_summary", "match_id": "demo", "innings_number": 1, "highlights": ["...", "...", "..."] }`

Clients must deduplicate by ball sequence/message ID. Redis Pub/Sub is optional at runtime; PostgreSQL remains the persisted replay source.

## Predictions and leaderboard

### `POST /api/matches/:id/predictions`

Requires an authenticated fan or admin. The user ID is taken from the JWT, not the request body.

Request:

```json
{ "innings": 1, "over": 1, "bucket": "0-5" }
```

Valid bucket values: `0-5`, `6-10`, `11+`.

Success: HTTP `201`.

```json
{
  "prediction": {
    "id": 1,
    "match_id": "demo",
    "innings_number": 1,
    "over_number": 1,
    "user_id": "uuid",
    "bucket": "0-5",
    "created_at": "..."
  }
}
```

At most one prediction per user/innings/over is accepted. It is accepted only for the upcoming unstarted over (`Math.ceil(legalBalls / 6) + 1`) before its first legal delivery. Errors: `400` invalid request, `401` missing/invalid token, `404` match/innings not found, `409` locked/duplicate prediction, `500` storage failure. Error body: `{ "error": "..." }`.

### `GET /api/matches/:id/predictions`

Requires authentication. Returns `{ "predictions": [...] }` for the authenticated user. Each prediction includes `id`, `matchId`, `innings`, `over`, `userId`, `userName`, `bucket`, `createdAt`, `actualRuns`, and `points`. `actualRuns` and `points` are `null` until that over is complete.

### `GET /api/matches/:id/leaderboard`

Public; a valid optional Bearer token adds `currentUserRank`.

```json
{
  "leaderboard": [
    {
      "rank": 1,
      "userId": "uuid",
      "name": "Fan",
      "points": 10,
      "predictions": 1,
      "exactPredictions": 1,
      "completedPredictions": 1
    }
  ],
  "currentUserRank": 1
}
```

Points: exact bucket `10`, adjacent bucket `3`, otherwise `0`. Ties are ordered by points, exact predictions, completed predictions, then name.

## Chat

### `GET /api/matches/:id/chat`

No authentication. Returns `{ "messages": [...] }` containing the latest 100 approved messages in chronological order.

### `POST /api/matches/:id/chat`

Requires authentication.

```json
{ "text": "Come on India!" }
```

Success: HTTP `201`, `{ "message": { "id", "match_id", "user_id", "user_name", "text", "created_at" } }`. Accepted messages are persisted and broadcast over WebSocket. Server-side limit: five attempts per user per match per ten-second window.

Errors: `400` invalid/empty/overlong message, `401` missing/invalid token, `422` AI moderation rejected the message, `429` rate limit exceeded, `503` moderation unavailable, `500` storage failure. Error body: `{ "error": "..." }`.

## Ask the Match

### `POST /api/matches/:id/ask`

No authentication.

```json
{ "question": "Who is batting?" }
```

Success: HTTP `200`, `{ "answer": "..." }`. Answers are composed from stored match data; unsupported or unavailable facts return: `That information is unavailable in the stored match data.` AI unavailable: HTTP `503`, `{ "error": "Ask the Match AI is temporarily unavailable" }`. Invalid question: HTTP `400`; unknown match: HTTP `404`.

## Push notifications

### `GET /api/push/vapid-public-key`

No authentication. Success: `{ "publicKey": "..." }`. VAPID not configured: HTTP `503`, `{ "error": "Web Push is not configured" }`.

### `POST /api/push/subscriptions`

Requires authentication.

```json
{ "subscription": { "endpoint": "...", "keys": { "p256dh": "...", "auth": "..." } } }
```

Success: HTTP `201`, `{ "subscribed": true }`. Invalid subscription: HTTP `400`.

### `DELETE /api/push/subscriptions`

Requires authentication.

```json
{ "endpoint": "..." }
```

Success: `{ "subscribed": false }`. Invalid endpoint: HTTP `400`.

## Simulation

### `POST /api/matches/:id/simulate`

Requires Bearer JWT and `admin` role. No request body specified. Success: `{ "ball": <stored ball row or null> }`. Errors: `401` unauthenticated, `403` not an admin, `404` match not found, `500` simulation failure.

## Architecture

- Frontend: React + Vite.
- Backend: Node.js + Express.
- Database: Supabase PostgreSQL.
- Realtime: native WebSocket; optional Redis Pub/Sub for cross-instance events.
- Authentication: JWT.
- AI: Gemini Developer API through server-side configuration.
