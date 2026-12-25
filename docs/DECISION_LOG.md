# Krikbuzz Live — Engineering Decision Log

Maintain chronologically from Day 1 for the 15–20 minute AI walkthrough.

## 2026-12-24 — Initial Architecture & Tooling Decisions

1. **Single TypeScript Monolith (`Express` + `ws` + `pg` + Next.js static export in production)**
   - **Why:** The brief requires `< 1s` ball fan-out to 50+ concurrent WebSocket clients, an always-live 3-second simulator, and zero split-origin auth/WS fragility on free-tier hosting. Keeping API, WebSocket hub, simulator, and compiled frontend in one long-lived Node process gives in-memory direct fan-out after DB commit without extra network hops, runs cleanly within 512 MB RAM if hosted on Render Free, and is straightforward to explain in the walkthrough.
   - **Alternative rejected:** Hosting backend on Vercel serverless (explicitly incompatible with persistent WS + 3s loop) or splitting backend and frontend across two free hosts (introduces CORS/WS URL divergence and cold-start skew).

2. **Raw Parameterized `pg` Queries + Numbered SQL Migrations (instead of Prisma/TypeORM)**
   - **Why:** Strict control over transactions (`BEGIN`/`COMMIT` for monotonic `seq` allocation and idempotent over scoring), `UNIQUE` constraint conflict handling (`23505` -> HTTP `409`), `pg_try_advisory_lock` for single-leader simulation, explicit `EXPLAIN` index verification, and zero N+1 queries. Also avoids heavy ORM binary/engine memory overhead on free tiers.

3. **Rejecting Render Free Postgres in favor of Supabase Free or VM-local Postgres**
   - **Why:** Render Free PostgreSQL databases expire after 30 days (~2027-01-23), which is before the competition requirement that the live link stay up through 2027-01-31.

4. **AI SDK Choice (`@google/genai >= 3.8.0` with Gemma 4 / Gemini Flash-Lite + Provider Abstraction)**
   - **Why:** Verified against current Gemini API docs (`@google/genai` replaces deprecated `@google/generative-ai`; Gemma 4 `gemma-4-31b-it` / `gemma-4-26b-a4b-it` offer free-tier capacity suited for high-frequency commentary while reserving `gemini-3.5-flash-lite` for moderation & Ask). All calls sit behind a clean provider interface (`gemini | mock | disabled`) configurable via environment variables.

5. **Lease-Row Simulator Lock (`simulator_lock`) Instead of Session Advisory Locks**
   - **Why:** Supabase Free connection pooler (Supavisor transaction mode) does not preserve session-scoped `pg_try_advisory_lock`. Using an atomic `INSERT ... ON CONFLICT DO UPDATE` lease row with a 15-second heartbeat TTL in `simulator_lock` works identically across Supabase direct/pooled Postgres and local PGlite.

6. **Local `@electric-sql/pglite` Fallback Strictly Scoped to Non-Production**
   - **Why:** Enables executing real PostgreSQL SQL migrations, `UNIQUE` constraint checks, `FOR UPDATE` transactions, and `EXPLAIN` index plans locally before `DATABASE_URL` is configured, while `loadEnv` strictly forbids running PGlite when `NODE_ENV=production`.

7. **Next.js 15 Static Export (`output: 'export'`) Served from Express (`web/out`)**
   - **Why:** Eliminates running a second Node server process inside Render Free's 512 MB RAM budget, removes cross-origin CORS/WS split issues, and keeps initial `/` First Load JS at `116 kB`. Next.js dev server on `:3000` still proxies to `:4000` for hot-reload local development.

8. **Prioritize `gemma-4-26b-a4b-it` Before `gemma-4-31b-it` with Honest 39% / 61% Measured Coverage**
   - **Why:** The 600-ball / 30-minute live benchmark (`docs/ai-gate-report.json`) measured `212` successes / `292` failures on `gemma-4-26b-a4b-it` vs `22` successes / `368` failures on `gemma-4-31b-it` due to upstream `503 UNAVAILABLE` and `504 DEADLINE_EXCEEDED` spikes (`2,198 ms` avg latency). Putting `gemma-4-26b-a4b-it` first maximizes AI throughput while deterministic templates (`commentary_source: 'fallback'`) guarantee non-blocking 3-second delivery without mislabeling templates as AI.

9. **Deterministic Facts First + Strict Summary/Player Attribution Verification for Ask the Match**
   - **Why:** Even with `temperature: 0`, free-tier LLMs can swap player names or reuse team totals when summarizing JSON. Computing verified match facts deterministically from PostgreSQL (`ball`/`match` tables) and rejecting any phrased LLM output that introduces numbers absent from that specific fact summary or swaps/drops squad player names prevents hallucinated sports stats.

10. **Self-Hosted `.woff2` Fonts via `next/font/local` + `.dockerignore` (Offline Container Builds)**
    - **Why:** Loading `Inter`, `Barlow Condensed`, and `JetBrains Mono` from `next/font/google` failed during Render Docker builds due to outbound Google Fonts fetching in webpack. Committing the 9 Latin `.woff2` font files (~203 KB total) under `web/src/app/fonts/` and switching `layout.tsx` to `next/font/local` (with `.dockerignore` excluding host `node_modules`) makes `docker build --no-cache .` 100% self-contained and verified at `61.4s`.

11. **Adaptive AI Queue Health Weighting, Jittered Backoff Retry, and `gemini-3.1-flash-lite` Switch**
    - **Why:** Live diagnostics showed `gemini-3.1-flash-lite` responded in `878 ms` vs `4,445 ms` on `gemini-3.5-flash-lite` and aligns with the verified `15 RPM / 250K TPM / 500 RPD` free-tier budget for Moderation & Ask. For commentary, shortening prompts cut average input tokens by `54%` (`136 -> 62.6` tokens/call, `< 2,000 TPM` under 16K TPM), while adaptive failure streaks (`[0s, 2.5s, 8s, 20s]`) + `1.5s–2.1s` backoff retry prevent `gemma-4-31b-it` timeouts from blocking healthy `gemma-4-26b-a4b-it` capacity. Honest `commentary_source: 'ai' | 'fallback'` remains strictly enforced.

12. **Multi-Provider Commentary Failover Chain (`Gemini Gemma -> Groq Llama -> Deterministic Fallback`) & Broadcast Lower-Third UI**
    - **Why:** A single hosted free-tier provider (`Gemini Gemma`) experienced peak evening `503`/`504` spikes reducing live AI coverage to `10%`. Adding `GroqAiProvider` (`llama-3.1-8b-instant`, `llama-3.3-70b-versatile`) in an independent per-provider RPM pool enables zero-backoff cross-provider failover whenever Gemini errors or cools down, activates automatically as soon as `GROQ_API_KEY` is provided, and degrades gracefully when omitted. Migration `003_commentary_provider.sql` persists `commentary_provider` and `commentary_model` honestly per ball while preserving strict `'ai' | 'fallback'` checks. On the UI side, `computeWinProbability` computes honest logistic win probabilities strictly from DB state, and the broadcast stadium Hero + Momentum Strip + Over Separators + Podium Leaderboard upgrade first-glance polish across desktop and mobile without breaking M1–M7 contracts.

13. **P4 G2 Idempotent AI Innings Summary (`innings_summaries`) with Strict 3-Highlight Verification**
    - **Why:** Implemented G2 strictly after M1–M7 & PR #3 passed on live `0dki`. Generating summaries asynchronously on `onInningsEnded` (and `innings_break` recovery) with `ON CONFLICT (match_id, cycle, innings) DO NOTHING` avoids duplicate generation or blocking innings breaks. Deterministic facts (top scorer, best bowler, turning-point over) anchor every highlight and `verifyPhrasedAnswerAgainstSummary` + exact `highlights.length === 3` check guarantees AI phrasing can never hallucinate extra runs or players.

## 2026-12-25 — P4 Bonus Features & Final Production Hardening

14. **PWA Offline Scorecard Without Caching Live API/WebSocket Traffic & Graceful Voice Ask**
    - **Why:** Added `manifest.webmanifest`, `/sw.js`, `ServiceWorkerRegistrar`, and `localStorage` scorecard snapshots (`krikbuzz_offline_snapshot_<matchId>`) behind an explicit `"Offline cached scorecard"` banner so fans can inspect scorecards offline, while strictly bypassing `/api/*` and `/ws*` in `sw.js` and setting `Cache-Control: no-cache` on `sw.js` so live online streams never serve stale state. Added optional Web Speech API Voice Ask in `AskPanel.tsx` behind client feature detection with graceful unsupported/permission messaging.

15. **G1 Redis Deferred on Single-Instance Render Free + G2 Parser Polish (`PR #5`)**
    - **Why:** Left single-instance Render Free free of unprovisioned external Redis dependencies (`G1` deferred per P4 cut-order rather than shipping an untested mock dependency). Added `<think>` / JSON block extraction, trailing-zero decimal equivalence (`8.60 -> 8.6`), and full `env.groqModelList` failover targets for G2 innings summaries (`44/44` Vitest pass).

16. **Persistent UTC-Day AI Quota Budgeting & High-Impact Key-Moment Tiering (`PR #6`, `6a0c3af`)**
    - **Why:** Overnight traffic (~`28,800` balls/day at 3s ticks) exhausted Groq's `100 RPD` free caps and left live commentary degraded to 100% fallback when Gemma hit peak `503`/`504` load. Added PostgreSQL `004_ai_quota_budget.sql` (`ai_daily_usage`) + `QuotaBudgetTracker` (`utc_day_cumulative` hourly/daily limits, `RPD_EXHAUSTED` header detection + UTC-midnight cooldowns), `Pool 3` (`gemini-3.5-flash-lite`, `gemini-flash-lite-latest`, `gemini-3-flash-preview` via `v1beta` `generateContent` `MINIMAL` thinking), and `classifyBallPriority` so scarce Pool 2/3 quota fires only for Key Moments (`wickets/4s/6s/over-ends/openers/death-overs`) while hard-excluding `gemini-3.1-flash-lite` for Moderation, Ask & G2. Measured live `0dki` recovery from `26.7%` to `29.5%` overall (`70.0%` Key Moments) and steady `23.7%` AI while preserving reserve quota.

17. **Minimal Dark Broadcast UI Design Freeze (`#0A0A0B` Hairline Aesthetic, `PR #6`)**
    - **Why:** Replaced the residual green-tinted slate background, neon-lime active buttons, and radial hero glow with a pure near-black `#0A0A0B`/`#111113` broadcast desk inspired by FotMob, Sofascore, CREX, and ESPNcricinfo: centered `60–108px` condensed numerals flanked by thin team accent borders (`#36B6A0` MAR / `#E8B84E` BLZ), pure white active tabs, hairline borders, quiet AI/Fallback telemetry labels, and `22px` mobile circular outcome dots fitting all 12 balls inside `390px`. Design frozen after Desktop + Mobile live verification.
