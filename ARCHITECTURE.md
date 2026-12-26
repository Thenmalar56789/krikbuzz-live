# Krikbuzz Live Architecture

## Runtime overview

```text
Mobile / desktop browser
  React dashboard + service worker
       | same-origin HTTP / WebSocket
       v
  Express API + WebSocket hub + demo simulator
       | transactions and replay       | optional Pub/Sub
       v                               v
  Supabase PostgreSQL              Redis
       ^
       | bounded facts / generated text
       v
  Gemini API (optional configuration)
```

The production container builds the Vite client and serves its static files from Express, keeping REST, WebSocket, and browser requests on one origin. Development uses Vite's `/api` and `/ws` proxies.

## Responsibilities

- **React client:** seven match-centre views, auth state, live score/feed, predictions, leaderboard, fan chat, Ask the Match, connection/error/retry states, and mobile navigation.
- **Service worker:** caches the application shell and uses network-first retrieval for the latest scorecard. A previously cached scorecard remains available offline.
- **Express API:** validates request input, authenticates JWTs, enforces admin/fan access, and delegates persistence and match logic to services.
- **Match service:** serializes demo deliveries by locking the match row, applies legal-ball and score changes in a transaction, stores an increasing sequence, commits, and only then broadcasts the delivery.
- **WebSocket hub:** sends new events locally and buffers live deliveries while a client replays its requested history.
- **Simulator:** seeds the demo idempotently and produces deliveries every two seconds. Player-stat caches are reconciled from stored balls during seed/startup.
- **AI services:** Gemini produces commentary, classifies Ask intents, moderates chat, and selects summary fact IDs. Ask responses are constructed from database results, not generated match statistics.
- **Push service:** stores browser subscriptions and claims each `(match, delivery, endpoint)` before sending a wicket notification.

## Persistence

The existing Supabase tables are the source of truth for `users`, `matches`, `players`, `innings`, `balls`, `predictions`, and `chat_messages`. Feature additions are additive: `fan_chat_attempts`, `innings_summaries`, `push_subscriptions`, and `wicket_notification_deliveries`.

`balls.seq` is the global per-match replay cursor. `matches.next_seq` is advanced in the same transaction as the delivery. Innings totals and legal-ball counters are updated from the same delivery facts; the scorecard can be checked against the underlying balls.

The schema is hosted in Supabase; no complete DDL for the pre-existing tables is checked into this repository. Do not replace or recreate those tables during deployment. Each backend process caps its PostgreSQL pool at five connections by default (configurable from one to five), preserving capacity for a second app process and other Supabase clients.

## API and live-delivery flow

The competition paths and request/response shapes are documented in [API_CONTRACT.md](./API_CONTRACT.md). The core paths include health, signup/login, match and ball history, scorecard, predictions, leaderboard, chat, Ask, and admin simulation.

1. The simulator acquires a match-row lock and the active-innings lock.
2. It inserts a delivery and updates the innings, player statistics, match cursor, and any completed-over prediction scores in a transaction.
3. After commit, the service broadcasts the stored ball as `{ "type": "ball", "seq": <integer>, ... }`.
4. A client connects to `/ws?matchId=<id>&since=<seq>`. The server reads persisted balls after that sequence, buffers concurrent events, merges and sorts both sets, then streams newer events.
5. On a detected client gap, the browser fetches the missed REST history and reconnects if necessary.

Redis Pub/Sub fans events from one backend process to sockets connected to other processes. PostgreSQL history remains the recovery mechanism because Pub/Sub is not durable. When Redis is not configured, broadcasts are process-local. For scaled production, run only one simulator leader (or add a distributed lease); otherwise every backend process starts its own serialized simulator loop.

## AI grounding and failure behavior

- **Commentary:** when `GEMINI_BACKGROUND_AI_ENABLED=true`, a persisted delivery and its player names are passed to Gemini after the WebSocket broadcast. Generated text is saved to that ball and broadcast separately. This background setting defaults to `false` to prevent unexpected recurring usage. Provider failures are logged and do not delay scoring or live delivery.
- **Ask:** PostgreSQL supplies the current innings, batting players, player runs, and supported facts. Gemini classifies the question intent only; the API formats the answer from those retrieved values and returns an unavailable response for unsupported/missing facts.
- **Moderation:** Gemini classifies fan text before persistence/broadcast. Provider errors fail closed with `503`; abusive content is rejected with `422`. The database-backed per-user rate limit is five attempts in ten seconds.
- **Innings recap:** stored totals and top-performer facts are prepared by the server; the model selects exactly three allowed fact IDs, which are validated before persistence.

AI endpoints requiring Gemini need `GEMINI_API_KEY`. Simulator-triggered commentary and summaries additionally require `GEMINI_BACKGROUND_AI_ENABLED=true`; verify account quota, pricing tier, and data-use terms before opting in.

## Scale and trade-offs

- PostgreSQL row locks preserve a single monotonically increasing match sequence across concurrent simulator calls. Keep the sum of `DATABASE_POOL_MAX` across replicas below the Supabase pooler's client limit; the default of five allows two replicas with headroom.
- Redis Pub/Sub is a lightweight multi-instance fan-out, but it is at-most-once. Reconnect replay comes from PostgreSQL.
- The current WebSocket hub holds process-local socket sets; Redis distributes events but not connection state.
- The simulator should have one elected leader in a multi-replica deployment to retain intended cadence.
- Player statistics are cached on player rows for quick scorecard reads and reconciled from deliveries during seed/startup.
- The service worker favors a current network scorecard and falls back to its last cached response offline.

## Deployment

The root [Dockerfile](./Dockerfile) is the platform-neutral production build. The backend serves `client/dist`; `/api/health` is the health-check route. Configure `DATABASE_URL` and a strong `JWT_SECRET` in the host's secret store. Configure `GEMINI_API_KEY`, `REDIS_URL`, and the three VAPID values to enable on-demand AI, cross-instance broadcast, and push respectively. Opt into recurring simulator AI calls separately with `GEMINI_BACKGROUND_AI_ENABLED=true` only after checking account-specific quota and cost.

Same-origin static serving and API/WebSocket paths have been smoke-tested locally. The container image has not been built because Docker is unavailable in the current environment. No production host/account has been provisioned; local Gemini credentials exist, but the production provider setup, Redis, and VAPID remain outstanding, so no live deployment is claimed.
