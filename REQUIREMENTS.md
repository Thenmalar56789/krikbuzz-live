# Krikbuzz Live Requirements

## Source and classification

- **Official source:** the complete “India AI Open 2026 – Round 2, Full Stack Developer Track” statement supplied in this task.
- **Contract source:** [`API_CONTRACT.md`](./API_CONTRACT.md), checked against the route and service code currently in the workspace.
- **Competition source URL:** none was included. This document records the supplied statement; it does not claim independent verification against a published competition website.
- **Official** below means a requirement stated in the supplied competition statement. **Product addition** means a requested product/UI detail that supplements those requirements. Numeric scores are reproduced only where the statement assigns them.
- **Contract gaps** are explicitly identified. They must be resolved consistently during implementation without changing any specified path, method, or request shape.

## 1. Official mandatory requirements

### M1 — Authentication and roles (10 points)

- Support signup and login.
- Hash passwords securely.
- Authenticate requests with JWT Bearer tokens.
- Support `fan` and `admin` roles.
- Enforce authorization on the server.
- Restrict the simulation endpoint to admins.
- Never allow a user to set or elevate their own role through signup or other user-controlled input.

**Evaluation evidence:** signup/login and token behavior; stored password hashes; fan/admin authorization tests; a fan cannot use the admin simulation endpoint or elevate their role.

### M2 — Live match and accurate scorekeeping (12 points)

- Store every delivery and assign it an increasing sequence number.
- Keep totals consistent with stored deliveries: runs, wickets, overs, legal balls, run rate, batter and bowler statistics, extras, and wicket information.
- Wides and no-balls are not legal deliveries and must affect the score correctly.
- Advance overs using legal deliveries only.
- Rotate strike correctly; handle wickets correctly.
- Transition innings correctly.
- Keep the scoreboard consistent with the persisted ball data.
- Run the `demo` match continuously, producing at least one ball every three seconds, including across innings transitions; update the frontend without a refresh.

**Evaluation evidence:** compare scorecard aggregates to stored balls; test legal/illegal delivery accounting, over and strike transitions, wickets, innings transitions, monotonically increasing sequences, and uninterrupted demo simulation.

### M3 — Real-time WebSocket updates (20 points)

- WebSocket URL: `/ws?matchId=<id>&since=<seq>`.
- Broadcast every ball in a message with `type: "ball"` and an increasing integer `seq`.
- Deliver updates to connected fans within one second.
- On reconnect, replay every missed delivery in order before newer live deliveries.
- Support at least 50 simultaneous clients in the required load test.
- Avoid duplicate and missing deliveries.

**Evaluation evidence:** multi-client delivery latency and equality of delivery streams; reconnect/replay ordering; no sequence gaps or duplicates; 50-client load-test results.

### M4 — Predictions and leaderboard (15 points)

- Let fans predict the total runs for the next over before that over begins.
- Supported buckets are exactly `0-5`, `6-10`, and `11+`.
- Lock predictions when the over starts.
- Enforce at most one prediction per user per over on the backend.
- Award 10 points for an exact bucket and 3 points for an adjacent bucket; otherwise award 0.
- Display a leaderboard.

**Evaluation evidence:** backend validation of bucket/over/user constraints, lock timing, exact/adjacent/non-adjacent scoring, persistence, and ranked leaderboard output.

**Unspecified by the source:** prediction success/error response bodies, whether a prediction endpoint requires authentication in addition to identifying a user, and how ties are ordered on the leaderboard.

### M5 — Fan chat and AI moderation (10 points)

- Provide persisted, real-time fan chat.
- Enforce a server-side limit of five messages per user per ten seconds.
- Use AI moderation to identify abusive messages.
- Reject abusive messages with HTTP `422`.

**Evaluation evidence:** persistence and real-time delivery; rate-limit tests; moderation acceptance/rejection tests, including `422` for rejected abusive content.

**Unspecified by the source:** chat success/error response bodies and the exact moderation provider/policy.

### M6 — AI commentary and Ask the Match (18 points)

**Commentary**

- Generate one line of AI commentary for every ball using actual delivery data.
- Do not block WebSocket broadcasting while commentary is generated.
- Do not invent events or statistics.
- Handle AI-service failures sensibly.

**Ask the Match**

- Support questions about batting players, score, wickets, run rate, and individual player runs.
- Answer using stored match data only.
- Do not invent statistics.
- Clearly state when the database does not contain the answer.

**Evaluation evidence:** commentary is tied to persisted deliveries and does not delay live delivery; failure behavior is visible and safe; question-answer tests compare every factual claim with database results and check the unavailable-data response.

### M7 — Responsive and accessible frontend (15 points)

- Use a mobile-first responsive design for mobile and desktop.
- Include loading, empty, and error states, plus retry behavior.
- Support keyboard navigation and screen readers.
- Show clear live status and update smoothly in real time.

**Evaluation evidence:** responsive viewport checks, accessibility/keyboard checks, live updates, and verified loading/empty/error/retry states.

### Official architecture requirements

The implementation is expected to include:

- A mobile-first client with live scoreboard, ball feed, predictions, leaderboard, chat, and Ask the Match.
- Backend APIs for authentication, match data, scorecard, predictions, leaderboard, chat, Ask the Match, and admin operations.
- A multi-client WebSocket hub with reconnect and ordered replay.
- A persistent ball simulator.
- Persistent storage for users, matches, players, innings, balls, predictions, and chat.
- AI services for commentary, Ask the Match, moderation, and innings summaries.

### Official engineering, deployment, submission, and walkthrough requirements

- Verify official documentation, free-tier/pricing limits, quotas, authentication, architecture/hosting compatibility, and regional availability before adding a provider.
- Document and preserve endpoint URLs, methods, request bodies, response structures, authentication, and errors; keep client and server contracts aligned.
- For failures, reproduce, inspect logs, identify root cause and affected files, make the smallest fix, and retest regressions.
- Keep a truthful project status with completed, pending, and known-issues sections. Do not call generated-but-unverified code complete.
- Keep secrets out of source control; maintain `.env.example`, use consistent variable names, validate required variables, keep AI keys server-side, and check Git history for leaked secrets.
- Test APIs, persistence, auth, authorization, WebSockets/reconnect, prediction scoring, moderation, AI grounding, responsive UI, production deployment, and 50 WebSocket clients. Do not report tests that were not run.
- Deploy early and verify repository/branch, root, build/start commands, environment variables, database, CORS, WebSockets, logs, persistence, and the live URL in an incognito browser.
- Keep the deployed app available through **January 31, 2027**.
- Prepare a public GitHub repository with no secrets, meaningful commits, working code, and clear structure.
- README must cover overview, features, stack, setup, environment variables and `.env.example`, test logins, feature status, deployment URL, and AI usage log.
- ARCHITECTURE documentation must cover diagram, responsibilities, database, API/WebSocket flows, AI, trade-offs, and scaling.
- Prepare public GitHub URL, live URL, and a three-line description; verify URLs before submission.
- Prepare the AI walkthrough on architecture, database, APIs, WebSockets/replay, auth, prediction scoring, commentary, grounded answers, 100,000-fan bottlenecks, Redis, debugging, AI-generated/reviewed output, and trade-offs. Be able to explain each important component and failure behavior; maintain an honest AI usage log.

## 2. Good-to-have requirements

### Provider research checked before implementation (2026-12-25)

- **Redis candidate:** Redis Cloud. Redis' official pricing page lists an always-free shared database of up to 30 MB, one database, limited data transfer, and best-effort SLA/community support; Essentials starts at $0.007/hour with a $5/month minimum. Redis' official command documentation lists `PUBLISH` and `SUBSCRIBE` as supported on Redis Cloud Standard and Active-Active. Redis recommends `node-redis` for Node.js; its connection URL supports host, credentials, database, and TLS.
  - Sources: [Redis pricing](https://redis.io/pricing/), [PUBLISH](https://redis.io/docs/latest/commands/publish/), [SUBSCRIBE](https://redis.io/docs/latest/commands/subscribe/), [Redis Pub/Sub semantics](https://redis.io/docs/latest/develop/pubsub/), [node-redis guide](https://redis.io/docs/latest/develop/clients/nodejs/).
  - **Compatibility caveat:** actual production hosting is not specified, so outbound Redis/TLS connectivity and free-tier suitability on the eventual host remain unverified. Redis Pub/Sub itself is at-most-once; PostgreSQL replay remains the recovery source when a subscriber disconnects.
- **AI candidate:** Gemini Developer API through Google's official `@google/genai` JavaScript SDK and Interactions API. API-key authentication is documented. India is listed as a supported region. The free tier is limited to certain models and its data may be used to improve Google products; the paid tier has higher limits and says submitted content is not used to improve products. RPM/TPM/RPD limits are project- and model-specific and must be checked in AI Studio for the account actually used.
  - Sources: [Gemini text generation/Interactions API](https://ai.google.dev/gemini-api/docs/text-generation), [pricing and data-use tiers](https://ai.google.dev/gemini-api/docs/pricing), [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits), [available regions](https://ai.google.dev/gemini-api/docs/available-regions).
  - **Compatibility caveat:** no API key, active account quota, model entitlement, production host, or deployment region was available to inspect. Use configuration rather than embedding keys; verify the model and account quotas before live operation. Do not send unnecessary personal data to an AI provider; a paid tier or explicit informed consent is required before production chat moderation if the provider's data-use terms would otherwise permit training use.
- **Provider decision:** Redis Cloud and Gemini Developer API are selected as implementation targets based on the official documentation above. This is not a claim that the application has been provisioned or deployed with either provider.

### G1 — Redis Pub/Sub

- Support broadcasting across two backend instances.
- Publish ball events and subscribe on other instances so fans connected to either instance receive them.
- Avoid duplicate broadcasts.
- Handle Redis connection failures gracefully.
- Verify provider documentation, connection method, free-tier limits, pricing, and production-host compatibility before selecting/implementing a provider.

**Evaluation:** demonstrate a ball published by one instance reaching clients on the other instance without duplicate delivery; demonstrate graceful Redis-failure behavior. **Numeric points are not specified.**

### G2 — AI innings summary

- At the end of an innings, produce an AI summary with exactly three highlights.
- Ground every highlight in actual stored match data; do not invent statistics or events.

**Evaluation:** verify three grounded highlights against persisted innings data, including safe behavior if generation fails. **Numeric points are not specified.**

## 3. Bonus requirements

### Bonus 1 — Wicket push notifications

- Notify fans when a wicket falls using browser push notifications.
- Request permission appropriately.
- Prevent duplicate notifications.

**Evaluation:** permission/denial behavior, delivery for a wicket, no duplicate notice. **Numeric points are not specified.**

### Bonus 2 — PWA offline scorecard

- Make the app installable as a PWA.
- Cache essential resources and the latest available scorecard.
- Show a clear offline indicator.
- Synchronize when connectivity returns.

**Evaluation:** installation, offline scorecard access, offline state, and return-online synchronization. **Numeric points are not specified.**

### Bonus 3 — Voice Ask the Match

- Capture a spoken question and convert it to text.
- Send the question through the existing Ask the Match API.
- Display the answer and read it aloud where supported.
- Keep a text alternative available.

**Evaluation:** voice-to-text, existing API integration, answer display/speech, and accessible text alternative. **Numeric points are not specified.**

## 4. Product and UI additions

These are requested product requirements, not separately scored official competition requirements. Where they overlap with M7 or an official capability, the official requirement remains independently applicable.

### Navigation and visual design

- Seven sections: Dashboard (default), Live Match, Scorecard, Predictions, Leaderboard, Fan Zone, Ask the Match.
- Collapsible icon-first sidebar that expands to labels; responsive mobile navigation.
- Dark navy theme with purple/blue accents, green LIVE status, clean typography, attractive cards, consistent spacing, smooth transitions, and uncluttered responsive layouts.

### Section content

- **Dashboard:** current match/teams, score, overs, wickets, run rate, recent deliveries, match status, navigation.
- **Live Match:** scoreboard, batting/bowling information, ball feed, AI commentary, live and connection status.
- **Scorecard:** batting/bowling statistics, extras, fall of wickets, innings totals, match information.
- **Predictions:** current over, next-over buckets, lock state, user's prediction, points, history.
- **Leaderboard:** fan ranks, points, prediction performance, current user's rank.
- **Fan Zone:** real-time chat, names, timestamps, emoji, moderation feedback, connection status.
- **Ask the Match:** chat-style AI, suggestions, question/answer history, loading/error states, voice input.

**Evaluation:** functional integration with real backend data; responsive and keyboard/screen-reader checks; controls must not be decorative or inert. **No additional numeric points are specified.**

## 5. Exact API and WebSocket contracts

The table records the required contract and notes where the supplied sources do not specify a response. Existing implementation behavior is included only as an audit observation, not as a new competition guarantee.

| Capability | Method and exact path | Request | Required response / behavior | Authentication |
|---|---|---|---|---|
| Health | `GET /api/health` | None | `200 { "status": "ok" }` | None |
| Signup | `POST /api/auth/signup` | `{ "email": "...", "password": "...", "name": "..." }` | `{ "token": "...", "user": { ... } }`; current source returns `id`, `name`, `email`, `role` and HTTP `201` | Public |
| Login | `POST /api/auth/login` | `{ "email": "...", "password": "..." }` | `{ "token": "...", "user": { ... } }`; current source returns `id`, `name`, `email`, `role` | Public |
| Match list | `GET /api/matches` | None | Contract names endpoint but gives no field-level schema; current source returns an array of match rows with `runs`, `wickets`, `legal_balls` aliases | Not specified |
| Ball history | `GET /api/matches/:id/balls?since=<seq>` | Non-negative integer `since` | `{ "balls": [...] }`, every returned ball has sequence greater than `since`, ordered ascending | Not specified |
| WebSocket | `/ws?matchId=<id>&since=<seq>` | Query values: match ID and non-negative integer sequence | For each ball: JSON with `type: "ball"`, integer increasing `seq`, plus ball data. Reconnect replays missed deliveries in order before newer events. Current server also sends `{ "type": "connected", "matchId": "...", "since": n }`. | None specified |
| Prediction | `POST /api/matches/:id/predictions` | `{ "innings": 1, "over": 1, "bucket": "0-5" }`; bucket exactly one of `0-5`, `6-10`, `11+` | Success/error bodies not specified; lock at over start; one per user/over | Not specified |
| Leaderboard | `GET /api/matches/:id/leaderboard` | None | Ranked leaderboard required; response shape not specified | Not specified |
| Chat | `POST /api/matches/:id/chat` | `{ "text": "..." }` | Persist and broadcast accepted chat; abusive content returns HTTP `422`; response body not specified | Not specified |
| Ask the Match | `POST /api/matches/:id/ask` | `{ "question": "..." }` | `{ "answer": "..." }`; answer grounded only in stored match data | Not specified |
| Simulate one ball | `POST /api/matches/:id/simulate` | None specified | Admin-only; current route returns `{ "ball": <ball-or-null> }` | Bearer JWT, admin |

Common authentication format: `Authorization: Bearer <token>`. The competition statement does not define detailed error response bodies/statuses except abusive chat `422`; existing auth and route validation behavior is not a substitute for a contract-wide error specification.

## 6. Feature dependencies

| Feature | Depends on |
|---|---|
| M1 auth/roles | User persistence, password hashing, JWT configuration, server-side route/middleware checks |
| M2 scoring/simulator | Match/player/innings/ball schema; deterministic legal-ball and score aggregation; transaction/sequence handling |
| M3 realtime | Persisted M2 deliveries, sequence cursor, WebSocket hub, replay/live-event ordering; G1 adds cross-instance transport |
| M4 predictions | M1 user identity; M2 innings/over state and actual completed-over score; persistence; leaderboard aggregation |
| M5 chat/moderation | M1 identity; chat persistence; server-side rate limiter; moderation service; realtime transport from M3 |
| M6 commentary | M2 actual delivery facts; asynchronous AI service; M3 broadcast must not await generation |
| M6 Ask | Persisted match/scorecard facts from M2 and a grounded retrieval/query layer; AI may phrase retrieved facts but cannot supply missing facts |
| M7 and product UI | API contracts, M1 session state, M2 live scorecard, M3 connection/replay, M4 predictions/leaderboard, M5 chat, M6 AI |
| G1 Redis | M3 local hub and serialized ball event; deployment/configuration for two server instances |
| G2 innings summary | Correct M2 innings completion and persisted innings/ball/stat data; AI service from M6 |
| Bonus 1 push | M3 wicket event, browser permission/subscription, push delivery configuration, duplicate/idempotency key |
| Bonus 2 PWA | Frontend build/route design, scorecard endpoint/cache key, service worker and offline synchronization |
| Bonus 3 voice | M6 Ask endpoint, browser speech recognition/synthesis support, accessible text path |
| Deployment/submission | Verified environment configuration, database/provider choices, tests, production hosting, README/architecture and AI usage log |

## 7. Requirement status at initial audit

See [`PROJECT_STATUS.md`](./PROJECT_STATUS.md) for the completed/pending/known-issues checklist. A feature is not considered complete solely because some source code exists; only executed verification can move it to completed.
