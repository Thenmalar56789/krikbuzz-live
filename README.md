# Krikbuzz Live

Krikbuzz Live is a mobile-first cricket match centre with a continuously simulated demo match, persistent ball-by-ball scoring, ordered WebSocket updates, fan predictions, a leaderboard, chat, and Ask the Match.

## Stack

- React, Vite, and CSS
- Node.js, Express, and WebSockets
- Supabase PostgreSQL
- Redis Pub/Sub for multi-instance WebSocket broadcasts (configure `REDIS_URL`)
- Gemini AI for commentary, chat moderation, Ask classification, and innings highlights (configure `GEMINI_API_KEY`)

## Local development

1. Use Node.js 22.12+ (Node 24 recommended).
2. Configure `server/.env` using `server/.env.example`. Required values are `DATABASE_URL` and `JWT_SECRET`; do not commit the resulting `.env`.
3. Start the backend:

   ```powershell
   cd server
   npm ci
   npm run dev
   ```

4. In another terminal, start the frontend:

   ```powershell
   cd client
   npm ci
   npm run dev
   ```

The Vite development server proxies `/api` and `/ws` to the backend on port 5000. The demo simulator starts with the backend and writes deliveries continuously.

## Test accounts

There are no shared test credentials. Fans can create an account through the signup form. Public signup always creates a `fan`; no administrator credentials are distributed with the project.

## Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Supabase PostgreSQL connection string |
| `DATABASE_POOL_MAX` | No | Maximum PostgreSQL connections per backend process; defaults to 5 (allowed range: 1-5) to leave headroom on Supabase's session pooler |
| `JWT_SECRET` | Yes | Bearer-token signing secret; use a long random value |
| `PORT` | No | Backend listen port; defaults to 5000 |
| `CLIENT_URL` | No | Allowed browser origin; defaults to `http://localhost:5173` |
| `GEMINI_API_KEY` | No | Enables AI commentary, moderation, Ask, and innings summaries |
| `GEMINI_MODEL` | No | Gemini model; defaults to `gemini-helium` |
| `GEMINI_BACKGROUND_AI_ENABLED` | No | Opts into simulator-triggered commentary and innings-summary calls; defaults to `false` to avoid unexpected recurring model usage |
| `REDIS_URL` | No | Redis Pub/Sub connection for cross-instance WebSocket delivery |
| `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | No | Enables browser wicket push notifications |

Without the Gemini key, AI-backed requests return an explicit service-unavailable response and chat fails closed; they do not accept unmoderated messages. Without Redis, WebSocket delivery is process-local. Without VAPID settings, push notifications are disabled.
Simulator-triggered commentary and innings summaries are disabled unless `GEMINI_BACKGROUND_AI_ENABLED=true`; enabling them can make recurring Gemini requests.

## Tests and builds

```powershell
cd server
npm test
cd ..\client
npm run lint
npm run build
```

## Container deployment

The root `Dockerfile` builds the client and runs the backend in one container. This keeps API requests and WebSockets same-origin; the server serves `client/dist` when that build exists. Build and run it on a Docker-compatible host:

```powershell
docker build -t krikbuzz-live .
docker run --rm -p 5000:5000 `
  -e DATABASE_URL="<Supabase connection string>" `
  -e JWT_SECRET="<long random secret>" `
  -e PORT=5000 `
  krikbuzz-live
```

Set optional Gemini, Redis, and VAPID variables in the host's secret/environment configuration. `GET /api/health` verifies PostgreSQL connectivity and returns `503` when the database is unavailable. Verify it, `GET /api/matches`, and the `/ws?matchId=demo&since=<seq>` connection after deployment. A production host/account and its secrets still need to be provisioned; this repository does not claim a live deployment.

## Feature status

See [PROJECT_STATUS.md](./PROJECT_STATUS.md) for verified results and provider/deployment blockers. See [REQUIREMENTS.md](./REQUIREMENTS.md) and [API_CONTRACT.md](./API_CONTRACT.md) for the requirement checklist and API shapes.

## AI usage

See [AI_USAGE_LOG.md](./AI_USAGE_LOG.md) for the AI data-flow and verification log. Gemini receives individual persisted delivery facts for one-line commentary, structured match questions for intent classification, chat text for moderation, and innings facts for selecting three highlights. Ask answers are formatted from PostgreSQL results rather than model-generated statistics. Configure account data-use terms and quotas before production use of fan-generated chat.
