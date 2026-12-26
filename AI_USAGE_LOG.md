# AI Usage Log

## Provider

- **Provider:** Google Gemini Developer API via `@google/genai`.
- **Default model:** `gemini-helium`; model availability was confirmed in the configured key's model list on 2026-12-25.
- **Credential:** configured only through `GEMINI_API_KEY` in the ignored backend environment file. The key is not committed, logged, or exposed to the frontend/build.
- **Current verification:** four initial real provider checks passed for safe-message moderation, synthetic-ball commentary generation, Ask intent classification, and three-fact summary selection. Four additional provider-backed application/service checks passed: chat moderation plus message persistence/API retrieval, a database-grounded Ask response, commentary persistence plus WebSocket broadcast, and summary persistence plus API retrieval. A subsequent single commentary retry failed with the generic provider error and produced no saved commentary. Five isolated mock-client tests and HTTP/WebSocket regressions pass.
- **Cost guard:** official documentation lists standard Helium usage as free on the Free tier and $1.50 per million input tokens / $7.50 per million output tokens on the paid tier. The key's project tier, remaining quota, and recent usage require signing into AI Studio and could not be inspected here. Simulator-triggered Gemini commentary and summaries are now opt-in via `GEMINI_BACKGROUND_AI_ENABLED=true`; the default is disabled.
- **Unexpected background activity:** a prior server process loaded `GEMINI_API_KEY` from `.env` even though its process-level value had been set to an empty string. Over UTC 14:24:46-14:35:26 on 2026-12-25, it queued commentary work for 277 deliveries (seq 6490-6766); 12 commentary outputs were stored and 265 were missing. Summary jobs were queued for innings 50-52; only inning 50 has a stored summary. Logs show repeated provider failures. The API request count, tokens, quota impact, and billed amount cannot be determined without the signed-in usage dashboard.
- **Pricing/rate-limit references:** [Helium model and pricing](https://aistudio.google.com/docs/models/gemini-helium), [rate limits](https://aistudio.google.com/docs/rate-limits), and [account usage dashboard](https://aistudio.google.com/usage).

## Data sent and use

| Feature | Data sent to Gemini | Model task | Grounding / persistence |
| --- | --- | --- | --- |
| Ball commentary | One persisted delivery's innings, over, ball, batter/bowler names, runs, extras, wicket and legal-ball facts | Generate one short line | Persisted on the associated ball and broadcast separately after the ball event |
| Ask the Match | The user's question and the server-provided list of match player names | Classify a supported question intent and player name | PostgreSQL supplies the answer facts; the server formats the answer and does not use model-generated statistics |
| Chat moderation | The submitted message text | Return an abusive-content classification | Rejected content is not persisted or broadcast; provider failure fails closed |
| Innings summary | Derived score, over, wicket, top-batter and top-bowler facts | Select three distinct fact IDs | The server validates IDs and emits only the corresponding stored fact text |

## Safeguards and open verification

- AI calls are server-side and never block ball persistence or the initial WebSocket broadcast.
- Ask answers are constructed from database values; unsupported or absent facts produce an explicit unavailable answer.
- Chat moderation errors return an unavailable response instead of accepting unmoderated content.
- The application does not send credentials or unrelated user profile fields to Gemini.
- Before production, verify the selected account's quota, pricing tier, region, and data-use terms. In particular, review the provider terms before sending fan-generated chat. Do not enable background Gemini calls until account-specific usage and limits are checked.
- Service-level regressions with injected AI outputs and a fake database passed for chat rejection/acceptance, commentary persistence, and summary persistence; all three event types reached real WebSocket clients through the production hub. No abusive prompt was sent, so live provider rejection remains unverified. One later controlled commentary attempt failed and was not retried. The earlier repeated background activity may have affected quota/billing; its amount is unknown. Simulator-triggered commentary and summaries default off through `GEMINI_BACKGROUND_AI_ENABLED=false`.
