# Krikbuzz Live – API Contract

## Base URL
/api

## Authentication

POST /api/auth/signup
Body:
{
  "name": "Fan",
  "email": "fan@example.com",
  "password": "password123"
}

POST /api/auth/login
Body:
{
  "email": "fan@example.com",
  "password": "password123"
}

Response:
{
  "token": "JWT_TOKEN",
  "user": {
    "id": "uuid",
    "name": "Fan",
    "email": "fan@example.com",
    "role": "fan"
  }
}

Authentication: Bearer token.

Roles: fan, admin.

## Health

GET /api/health

Response:
{
  "status": "ok"
}

## Matches

GET /api/matches

GET /api/matches/:id/balls?since=<seq>

Response:
{
  "balls": []
}

## WebSocket

/ws?matchId=<id>&since=<seq>

Ball message:
{
  "type": "ball",
  "seq": 1
}

Every ball must have an increasing sequence number.
Missed balls must be replayed before live events.

## Predictions

POST /api/matches/:id/predictions

Body:
{
  "innings": 1,
  "over": 2,
  "bucket": "6-10"
}

Allowed buckets:
0-5
6-10
11+

GET /api/matches/:id/leaderboard

Scoring:
Correct bucket: 10 points.
Adjacent bucket: 3 points.
Otherwise: 0 points.

One prediction per fan per over.

## Chat

POST /api/matches/:id/chat

Body:
{
  "text": "Come on India!"
}

Rate limit:
5 messages per 10 seconds.

Abusive messages:
HTTP 422.

## Ask the Match

POST /api/matches/:id/ask

Body:
{
  "question": "Who is the top scorer?"
}

Response:
{
  "answer": "..."
}

Answers must be grounded in stored match data.

## Simulator

POST /api/matches/:id/simulate

Admin only.

## Architecture

Frontend: React + Vite
Backend: Node.js + Express
Database: PostgreSQL
Realtime: Native WebSocket
Authentication: JWT
AI: LLM API
Scaling: Redis Pub/Sub