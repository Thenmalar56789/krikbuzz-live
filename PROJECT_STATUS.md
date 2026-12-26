# Krikbuzz Live Project Status

**Status date:** 2026-12-25  
**Scope:** static audit of the workspace against [`REQUIREMENTS.md`](./REQUIREMENTS.md), the supplied Round 2 statement, and [`API_CONTRACT.md`](./API_CONTRACT.md).  
**Verification rule:** source presence is not a passing test. No feature below is marked functionally complete unless runtime evidence is recorded.

## COMPLETED

- [x] Inventoried the project files and read the existing application source, package manifests, and API contract.
- [x] Cross-checked the supplied official requirements against the documented API paths and current routes.
- [x] Created `REQUIREMENTS.md`, separating official requirements, good-to-have requirements, bonuses, and product additions.
- [x] Recorded current source behavior and unresolved contract gaps rather than assuming undocumented responses.
- [x] Checked Redis Cloud/node-redis and Gemini Developer API official documentation for protocol/client use, pricing/free-tier caveats, data use, quotas, and regional availability; production-host/account compatibility remains pending.
- [x] **Phase 0 baseline:** frontend production build, backend startup, Supabase connectivity, health, match-list, and scorecard endpoints passed.
- [x] **M1 verification:** signup returned `201`; requested self-assignment of `admin` persisted as `fan`; stored password was bcrypt-hashed; normalized-email login passed; invalid password returned `401`; fan prediction-history returned `200`; unauthenticated simulation returned `401` and fan simulation returned `403`. A temporary user was assigned `admin` directly in the database, logged in with role `admin`, and successfully called simulation (`200`); the temporary user was deleted.
- [x] **M2 verification:** backend test suite passed (4/4); completed scorecards matched persisted delivery aggregates across 5 innings / 654 deliveries for totals, wickets, legal balls, overs, extras, batter statistics, and bowler statistics; stored sequence audit was contiguous; simulator cadence sample had a maximum gap of about 2.025 seconds. The live active-innings API snapshot was not used for a stable comparison because the simulator continued advancing.
- [x] **Current live API smoke:** health returned `{"status":"ok"}`, the match endpoint returned the demo match, and four new monotonically increasing deliveries appeared within a four-second sample.
- [x] **Database connection exhaustion fix:** reduced the per-process pool from 10 to a capped 5; consolidated the full scorecard from four queries per innings to four aggregate queries total; removed the browser's full-scorecard refetch after every delivery and apply live score/stat deltas from ball events. The previous runtime had logged Supavisor `EMAXCONNSESSION`, query timeouts, and resets.
- [x] **Database regression evidence:** 50 simultaneous scorecard requests all returned `200` (maximum 8.9 s); afterward `/api/health`, `/api/matches`, and the 43-innings scorecard returned successfully in 346 ms, 956 ms, and 605 ms. The 50-client WebSocket regression test passed with identical ordered streams, no gaps, and no client errors.
- [x] **Live UI regression:** over five seconds, the browser made one initial scorecard request while the sequence advanced from 5499 to 5502; dashboard and scorecard totals updated without per-delivery refetches.
- [x] **Simulator under DB stress:** three sequential deliveries were persisted in a four-second sample after the concurrent scorecard and WebSocket tests.
- [x] **Readiness check:** `/api/health` executes `SELECT 1` and returns the unchanged healthy response only when PostgreSQL is reachable; database failures return `503`.
- [x] Reconciled cached player statistics from persisted deliveries; the verified mismatch count fell from 5 to 0 without changing ball history or schema.
- [x] **M3 verification:** all 50 WebSocket clients connected and received 18 identical deliveries with no sequence gaps or errors; replay matched REST history and reconnect delivered new balls in order; 10 live post-handshake deliveries arrived within 1 second (maximum observed delay: 700 ms).
- [x] **M4 verification:** temporary fan accounts submitted all three buckets before an over; a simultaneous duplicate returned `409`; an unsupported bucket was rejected; after a 17-run over, persisted history awarded `[0, 3, 10]` points as expected, and the leaderboard contained all three users. Test accounts and predictions were removed after verification.
- [x] **M5 baseline verification (before key configuration):** the authenticated chat API counted exactly five attempts in ten seconds and returned `429` for the sixth. With no Gemini key, moderation failed closed with `503` and persisted no messages.
- [x] **M6 baseline safe-failure verification (before key configuration):** empty Ask input returned `400`, an unknown match returned `404`, and a grounded question without AI credentials returned a visible `503`.
- [x] **M5/M6 provider-contract tests:** five mocked AI-client tests passed for moderation JSON schema/input handling, supported Ask intents/player grounding inputs, bounded commentary output, three-ID summary schema, malformed output, and provider-error wrapping. These are isolated mock tests, not live Gemini verification.
- [x] **Current backend suite:** `npm test` passes 12/12 tests, including chat service/route persistence and WebSocket delivery, synthetic moderation rejection, and commentary/summary service persistence and WebSocket delivery with injected AI results.
- [x] **Gemini live provider checks:** the configured backend-only key listed 42 available models; `gemini-helium` supports content generation and passed four real provider checks (safe-message moderation, synthetic-ball commentary, Ask intent classification, and three-fact summary selection). The key is in the ignored server environment file and was not found in client source or build output. These checks do not exercise the complete HTTP/database/WebSocket flows.
- [x] **Live AI application integration:** four provider-backed checks passed: benign chat moderation accepted and persisted a message; Ask returned the exact current PostgreSQL wicket count; admin simulation generated, stored, and WebSocket-broadcast commentary; and summary generation stored three distinct facts returned by the API. Safe follow-up tests now cover chat and summary service-to-WebSocket paths with injected AI results.
- [x] **M5/M6 safe regressions:** using synthetic moderation and AI outputs with a fake database, the real chat service/route returned `422` without persistence/broadcast for rejection and persisted/broadcast an approved message. The commentary and summary services persisted results and delivered their events to real WebSocket clients. No Gemini requests were made by these regressions.
- [x] **Gemini cost guard:** official Helium pricing was checked. Account-specific tier/usage cannot be inspected without signing in to AI Studio. Added `GEMINI_BACKGROUND_AI_ENABLED`, default `false`, so the simulator cannot issue recurring commentary/summary calls unless explicitly opted in. With key loaded and flag off, health passed, simulator sequence advanced three deliveries in five seconds, and no new commentary rows were generated.
- [x] **Latest production-safe smoke:** backend restarted from current source with the Gemini key loaded and background flag off; `/api/health` returned `ok`, `/` returned `200`, simulator sequence advanced, and no commentary was generated automatically.
- [x] **PostgreSQL client-reset crash fix:** each newly connected pool client now has an error listener, in addition to the existing idle-pool error handler, so connection-reset errors on checked-out clients are logged rather than becoming uncaught EventEmitter errors. After restart, `/api/health` returned `ok`, `/` returned `200`, and the simulator advanced from sequence 7486 to 7489 in six seconds. The backend suite passed 12/12. The connection reset was not deliberately induced for a fault-injection test.
- [x] **Unexpected background AI usage recorded:** a prior backend process loaded the key from `.env` despite an empty process-variable override. Between 2026-12-25 14:24:46Z and 14:35:26Z, 277 deliveries (seq 6490-6766) queued commentary work; 12 commentary rows were saved and 265 remained empty. Summary jobs were queued for completed innings 50-52; only innings 50 has a saved summary. Repeated provider errors occurred; actual upstream request count, token usage, and billing are unknown.
- [ ] **Commentary follow-up:** one later controlled simulation with background AI explicitly enabled returned `AI commentary request failed`; no commentary was persisted for seq 6838. No retry was made. Earlier provider-backed commentary persistence and WebSocket delivery did pass.
- [x] **M7 targeted verification:** seven-section UI, mobile/desktop layouts, keyboard navigation, accessible live score/connection regions, error/retry states, and live ball updates passed browser checks. Mobile had no horizontal overflow. Fixed an Ask view effect that crashed React when opened.
- [x] **Bonus 2 verification:** service worker registered and controlled the production-served page; the scorecard endpoint returned the cached 12-innings response while offline, the offline indicator appeared, and it cleared after reconnect.
- [x] **Deployment preparation:** added a same-origin Docker build, SPA/static serving, README, and architecture documentation. Local static assets, health, and same-origin WebSocket smoke checks passed; Docker image build and live deployment are blocked by unavailable local Docker and production host access.
- [x] Added the AI usage/data-flow log and `server/.env.example` with required/optional variable names; updated the log with live provider-check results and remaining application-integration gaps.
- [x] **Bonus 3 UI wiring:** browser voice recognition populated the Ask input; typed fallback remained available; a mocked answer displayed and the read-aloud button passed its browser wiring check. This does not verify microphone audio quality or actual spoken output.

## IMPLEMENTED; VERIFICATION IN PROGRESS

- [x] **Backend foundation:** Express app, health route, auth routes/controller, bcrypt password hashing, JWT generation/verification, and admin authorization middleware; see M1 verification above.
- [x] **Match foundation and innings transition:** sequence/scoring audit and five completed-innings scorecard comparisons passed; simulator continues through alternating innings.
- [x] **WebSocket foundation:** ordered replay, buffering during replay, reconnect, live delivery, latency, and 50 simultaneous clients passed the checks recorded above.
- [x] **Simulator cadence:** configured for 2 seconds; observed persisted-delivery gaps were at most about 2.025 seconds in the measured sample.
- [x] **Frontend:** the dashboard, live match, scorecard, predictions, leaderboard, Fan Zone, and Ask views render and navigate; `npm run build` and `npm run lint` pass.
- [x] **Production serving:** when `client/dist` is present, Express serves the client app, manifest, and service worker without intercepting API or WebSocket routes.
- [x] **Bonus implementation present:** Redis Pub/Sub cross-instance fan-out, innings-summary fact selection/validation, and duplicate-guarded wicket push delivery are implemented; provider-dependent end-to-end checks remain open.

## PENDING

### Official mandatory

- [x] M1: signup/login, password hashing, role-escalation prevention, fan/admin authorization, and persisted admin-user login passed.
- [x] M2: delivery accounting, completed scorecard/batter/bowler aggregates, sequence continuity, innings transitions, and simulator cadence checks passed.
- [x] M3: ordered replay/reconnect, gap-free identical streams, sub-one-second live delivery, and 50-client validation passed.
- [x] M4: prediction persistence, pre-over lock, one-per-user/over uniqueness, exact/adjacent/no-match scoring, history, and leaderboard passed end-to-end verification.
- [ ] M5 (partially verified): rate limiting, fail-closed behavior, benign live moderation, and accepted-message persistence/API retrieval passed. Synthetic moderation results exercise the real service/route rejection (`422`, no persistence/broadcast) and acceptance/persistence/WebSocket path. Live Gemini rejection remains unverified because it would require sending abusive content.
- [ ] M6 (partially verified): the actual Ask endpoint returned the database's wicket count; real Gemini generated and persisted a three-fact summary in an earlier check; and mocked service regressions cover commentary/summary persistence and WebSocket delivery. Live commentary later failed repeatedly; its upstream cause and account usage remain unknown. Automatic background generation stays opt-in.
- [x] M7: responsive seven-section UI, live updates, keyboard navigation, accessible status/score regions, retry behavior, build, and lint passed targeted checks.

### Good-to-have and bonuses

- [ ] G1: Redis Pub/Sub implementation exists; verify two-instance fan-out, deduplication, and reconnect/failure behavior with a configured Redis service.
- [ ] G2: exactly-three-fact selection and ID validation are implemented; live summary generation, persistence, and API retrieval passed. The summary WebSocket event envelope passed a hub-level wire test; service-generated summary broadcast and provider failure handling remain unverified.
- [ ] Bonus 1: push subscription and duplicate-guarded wicket delivery code exist; verify permission, actual delivery, and duplicate suppression with VAPID keys and a push-capable browser.
- [x] Bonus 2: installable PWA assets, cached offline scorecard, offline state, and online reconnect synchronization passed targeted checks.
- [ ] Bonus 3: voice input, read-aloud, and text alternative are implemented and UI-wiring checked; verify real microphone capture and synthesized audio on a supported device.

### Product, delivery, and submission

- [x] Build the seven-section dashboard/navigation and requested section views; targeted live-data and responsive checks passed.
- [x] Documented unspecified success/error/auth contracts and aligned implemented client/server request and response shapes in `API_CONTRACT.md`.
- [ ] Expand automated backend/integration, AI-grounding, security, and load tests; focused backend tests, frontend lint/build, and the targeted checks above pass.
- [x] Verify live Supabase connectivity and the existing persistence paths without exposing credentials; feature tables remain additive. A complete DDL for pre-existing tables is intentionally not added.
- [ ] Provision Redis and verify account quotas, production host egress/TLS, and production provider configuration before deployment; Gemini model availability is verified, but account-specific tier/usage is not.
- [x] Verify the reduced PostgreSQL pool under concurrent API/WebSocket load and recheck readiness and database-backed routes after restart.
- [ ] Monitor Supabase connection usage after production deployment.
- [x] Add `server/.env.example` and validate required environment variables at startup.
- [ ] Review Git history for accidental secrets before publishing.
- [ ] Complete live deployment checks and walkthrough/submission materials.
- [ ] Verify production availability through January 31, 2027.

## KNOWN ISSUES AND RISKS

- The live active-innings scorecard comparison is race-prone while deliveries are being generated every 2 seconds; completed innings were compared against their persisted deliveries instead.
- `server/src/services/match.service.js` and most backend modules are untracked in the current Git worktree. `server/src/server.js` has pre-existing tracked modifications. These changes have been preserved; inspect status before staging or committing.
- No checked-in DDL/migration describes the pre-existing Supabase schema; the live schema and persistence paths for auth, balls, scorecards, and predictions were queried and verified. Feature tables are additive.
- Redis Pub/Sub support exists, but `REDIS_URL` is not configured locally; two-instance delivery is not verified.
- Production Supabase usage remains unobserved because no production host is provisioned; local pool/load regression checks pass after the connection-exhaustion fix.
- Four initial Gemini provider checks and four provider-backed application/service checks passed. A prior process then queued 277 commentary jobs over about 11 minutes; only 12 outputs were saved, and the actual Gemini usage/cost is unknown. The app now defaults background AI off. VAPID configuration is still absent.
- Live chat moderation accepted a benign message and the API returned the persisted message. Synthetic rejection and acceptance paths now cover route/service persistence and WebSocket behavior; no harmful text was sent, so live Gemini rejection remains unverified.
- A transient Supabase pooler DNS/connection reset previously crashed the backend when a checked-out `pg.Client` emitted an unhandled error. A per-client error listener is now installed; post-fix startup, health, root, and simulator progression checks pass. Fault injection and production-hosting/network verification remain outstanding.
- The competition statement gives no numeric scores for G1, G2, or the bonus features.
- Success/error schemas and auth requirements are not fully specified for prediction, leaderboard, chat, Ask, match-list, or WebSocket endpoints; see the contract gaps in `REQUIREMENTS.md`.
- The generic Docker deployment path is prepared but has not been image-built or deployed; Docker tooling, production host/account, and production URL are unavailable.
- The AI usage log is present. Walkthrough/submission details remain incomplete.
