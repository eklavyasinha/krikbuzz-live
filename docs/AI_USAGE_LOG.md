# Krikbuzz Live — AI Usage Log

Honest log of AI assistance used during development, what was verified manually, and what was corrected or rejected.

## 2026-12-24 — Day 1 (Phase 1 Audit, Gate Skeleton & Test Harnesses)

- **Tools used:** Antigravity agent (Gemini Hydrogen), `gemini-api_gemini-api-docs` MCP.
- **Where AI helped:**
  - Audited local tooling/runtimes (`Node v24.22.3`, `npm 11.19.1`, `git 2.54.0`, missing local Docker/Postgres/CodeRabbit CLI).
  - Verified `@google/genai` SDK `3.12.0` TypeScript declarations (`CreateModelInteraction`) and active model IDs (`gemma-4-31b-it`, `gemma-4-26b-a4b-it`, `gemini-3.5-flash-lite`).
  - Built Phase 1 Express + `ws` + PostgreSQL skeleton, T20 delivery engine + state reconstruction, quota-aware AI queue + deterministic fallback, Dockerfile, `render.yaml`, and 5 automated test/gate scripts.
- **Bugs caught and fixed during execution:**
  - `npm install @google/genai` initially installed `1.52.0` from `^1.0.0`; upgraded to `3.12.0` (`>= 3.8.0`).
  - `envSchema` rejected `PORT=0` for ephemeral test ports; fixed to `min(0)`.
  - `npm audit --omit=dev` flagged `zod < 4.6.6` high vulnerability; upgraded `zod` to `^4.x` (`found 0 vulnerabilities`).
  - `QuotaAwareAiQueue.drainAndStop()` left waiting rate-slot promises hanging past `db.close()`; added `slotAbortResolvers` cancellation + `waitForIdle()` so all 20 mock-benchmark balls reconciled cleanly (`2` AI + `18` fallback).
  - `tests/integration/wsReplayRace.test.ts` initially ran `Promise.all([step(), ...])` which collided on the single-tick guard; updated test to step sequentially while replaying.
- **Real verification executed:**
  - `vitest run`: `6/6` suites, `20/20` tests passed locally.
  - Built server (`dist/server/src/index.js`) verified at 3s tick cadence: 50-client WS fan-out `max=2ms` spread, `verify-live` reconnect replay passed, graceful `SIGTERM` shutdown passed.
  - Supabase Free PostgreSQL verified via `npm run db:init` (`001_init.sql` applied, `Index Only Scan using uq_balls_match_seq`).
  - Live Gemini/Gemma API inspection revealed `gemma-4-26b-a4b-it` / `gemma-4-31b-it` require `models.generateContent` with `ThinkingLevel.MINIMAL` (otherwise thinking exhausts `maxOutputTokens`) and Google API enforces `>=10000ms` server timeout (`400 INVALID_ARGUMENT` below 10s). Fixed in `server/src/services/ai/provider.ts` and started 600-ball / 30-min benchmark in background.

## 2026-12-24 — Day 1 (Phase 2 Backend, Frontend UI, CodeRabbit PR #1 & 600-Ball Gate Completion)

- **Tools used:** Antigravity agent (Gemini Hydrogen), `coderabbit_coderabbit` MCP (PR #1 review), built-in browser subagent (`http://127.0.0.1:4095`).
- **What was built & checked:**
  - Full M1–M6 REST/WS routes (`auth`, `predictions`, `leaderboard`, `chat`, `ask`, `scorecard`, `simulate`), M7 Next.js 15 static UI (`web/`), Supabase Free schema `002_core_features.sql`, and performance/security test suites.
  - Completed the full 30-minute (`1,805,190 ms`) live 600-ball Gemma benchmark (`docs/ai-gate-report.json`): `234/600` AI (`39.0%`) vs `366/600` fallback (`61.0%`), `2,198 ms` avg AI latency, `31,808` input / `7,635` output tokens. Upstream free-tier load spikes (`503 UNAVAILABLE` and `504 DEADLINE_EXCEEDED`) heavily affected `gemma-4-31b-it` (`22` ok / `368` fail) far more than `gemma-4-26b-a4b-it` (`212` ok / `292` fail).
- **Review & Browser Bugs Caught and Fixed:**
  - **CodeRabbit PR #1 (19 findings):** Fixed `TRUST_PROXY_HOPS`, role-conflict seeding rejection, SQL tuple `(created_at, id)` chat cursor pagination & empty-missing-cursor behavior, `lastSeq`-bounded scorecard snapshots, `409 SIMULATE_STEP_SKIPPED`, benign cricket idiom exemption in moderation (`chink in ... armour`), 3-URL spam detection, cycle-filtered `predictions/me`, pre-leaderboard `prediction_result` broadcast, `reconcilePendingSettlements` recovery across simulator ticks/restarts, `innings_break`/empty-Innings-2 Ask handling, previous vs current over selection, and strict `factsSummary`-only number + player-attribution guards on Ask phrasing.
  - **Browser E2E check:** Spotted slight clipping on the rightmost mobile `tabs-bar` tab (`Ask`); updated `.tabs-bar` on mobile to a 5-column equal grid in `web/src/app/globals.css`.
- **Verified checks:**
  - `npm run typecheck && npm run build && npm run build:web`: **PASS** (`116 kB` First Load JS on `/`).
  - `npm test` (`vitest run`): **PASS** (`11/11` files, `40/40` tests in `3.23s`).

## 2026-12-24 — Day 1 Evening (Render Deploy Fix, Live Verification, Priority 2 UI Upgrade & Priority 3 AI Queue)

- **Live Render deploy fix (`ee03bf1`):** Replaced `next/font/google` with self-hosted `.woff2` files + `next/font/local` and added `.dockerignore`, verified via clean `docker build --no-cache`, deployed cleanly to `https://krikbuzz-live-0dki.onrender.com`.
- **Live Render verification:** `gate:live` (**PASS** `[547..549]`), `gate:ws50` (**PASS** 50 clients, max `14ms` spread, `417ms` max created-to-receive), live desktop (`1440×900`) & mobile (`390×844`) browser E2E (**PASS** across signup, login, predictions, moderated chat `422`/`201`, Ask, scorecard), 2-hour live soak started in background (`docs/soak-report.json`).
- **Priority 2 UI Upgrade & Responsive Catch:** Built stadium-glow hero scoreboard, team crests, CRR/target/RRR chips, crease duel cards, sticky scroll mini-scorebar, SVG Manhattan & Progression Worm charts (`MatchCharts.tsx`), fixed 5-tab mobile bottom nav, and split auth showcase (`/login`, `/signup`). Browser verification caught a CSS cascade bug where `.btn` overrode `.hide-mobile-inline` on `390px` (fixed by moving `.hide-mobile-inline` after `.btn`/`.status-pill`, verified `Sign Out` fits inside `390px` at `300.3–374.0px`).
- **Priority 3 AI Diagnosis & Benchmark:** Verified `gemini-3.1-flash-lite` (`878ms`) vs `gemini-3.5-flash-lite` (`4445ms`), switched Moderation & Ask to `gemini-3.1-flash-lite` (`15 RPM / 250K TPM / 500 RPD`), compressed commentary prompts (`136 -> 62.6` avg input tokens/call), added adaptive transient cooldowns + jittered `503`/`504` backoff retry (`aiQueue.test.ts` updated and **41/41** tests pass), and measured 200-ball evening benchmark (`docs/ai-gate-report-200.json`: `20/200` AI / `10%`, `1,872ms` avg latency, `0/70` on `31b` vs `20/128` on `26b` under heavy peak `503`/`504` upstream demand spikes).
- **Broadcast Lower-Third Redesign & Groq Failover Chain (`feat/broadcast-ui-groq-chain`):**
  - Implemented `GroqAiProvider`, independent per-provider RPM pools in `QuotaAwareAiQueue`, `003_commentary_provider.sql` migration, and honest `commentaryProvider` / `commentaryModel` tracking (`42/42` unit/integration tests PASS).
  - Rebuilt broadcast UI (`Scoreboard.tsx`, `MatchCharts.tsx`, `BallFeed.tsx`, `PredictionsPanel.tsx`, `Leaderboard.tsx`, `ChatPanel.tsx`, `globals.css`) with diagonal `MAR` vs `BLZ` stadium hero, Win Probability estimate, Crease SR/Econ mini-bars & Partnership/Last-Wicket, Last-10-Overs Momentum strip, Over Separators, Over Challenge tiles, Top-3 Podium Leaderboard, and `[FILTERED]` moderation banner.
  - Caught & fixed 3 visual bugs during `1440×900` and `390×844` Playwright inspection: completed-match crease fallback (`"INNINGS LEADERS"` + `"WON BY X RUNS"`), mobile 2-row team hero (`"Mumbai Mariners"` & `"Bengaluru Blazers"` zero truncation + all 12 recent balls in 1 row + `top: 54px` solid sticky mini-scorebar), and compact `< 440px` header so `Sign Up` stays cleanly inside `390px`.
  - Discovered via Groq `/v1/models` check that deprecated `llama-3.1-8b-instant`/`llama-3.3-70b-versatile` returned `404` on current key; updated active chain to `qwen/qwen3.8-27b`, `allam-2-7b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b` (`reasoning_effort: 'low'` + `max_tokens >= 320`), applied `003_commentary_provider.sql` on Supabase, ran 200-ball dual-provider live benchmark (`docs/ai-gate-report-groq-200.json`: `199/200` AI = **`99.5%`**, `439 ms` avg latency, `groq: 175`, `gemini: 24`), and fixed all 9 CodeRabbit PR #3 findings before merge.
- **PR #3 Live Redeploy & P4 G2 Innings Summary (`feat/p4-innings-summary`):**
  - Merged PR #3 (`7689651`), verified live Render deployment on `0dki` (`gate:live` PASS `[2673..2675]`, `gate:ws50` PASS `6 ms` max spread, live `Groq` + `Gemma` commentary telemetry `#2661..#2666`, desktop + mobile live browser E2E PASS).
  - Implemented G2 (`summaryRepo.ts`, `inningsSummary.ts`, `InningsRecapCard.tsx`) generating 3 strictly grounded highlights (top scorer, best bowler, turning-point over) with Gemini Flash-Lite -> Groq failover -> deterministic fallback, `44/44` Vitest tests PASS.

## 2026-12-25 — P4 Final Delivery, Live Soak Completion & Final Verification (`b5e46d9`)

- **2-Hour Live Soak Completion (`docs/soak-report.json`):** Completed **`7,206,594 ms` (`2h 0m 7s`)** against `https://krikbuzz-live-0dki.onrender.com`: `2,341` balls (`finalSeq: 2935`), `0` duplicate seqs, `0` missing seq gaps, `7` auto-reconnects across mid-run deployments, `691/691` `/api/health` checks OK.
- **P4 Bonus & G2 Polish (`PR #5`, `b5e46d9`):** Added PWA Offline Scorecard (`manifest.webmanifest`, `/sw.js` with network-only `/api/*` & `/ws*` bypass, `localStorage` snapshot recovery + banner), Voice Ask (`AskPanel.tsx` Web Speech API mic toggle), and G2 `<think>` / JSON / decimal-equivalence parsing + multi-model Groq `summaryTargets` (`12/12` files, `44/44` tests PASS, `docker build` PASS `20/20`, `npm audit --omit=dev` `0` vulns).
- **Final Live Production Verification (`https://krikbuzz-live-0dki.onrender.com`):** Verified `gate:live` (`[20329..20333]` PASS), `gate:ws50` (`50/50` clients, `9ms` max fan-out spread, `478ms` max created-to-receive PASS), PWA asset headers (`200`, `no-cache`), desktop `1440×900` + mobile `390×844` full E2E PASS, and observed honest `commentaryProvider: 'fallback'` graceful degradation after ~`17,400+` continuous overnight deliveries reached free-tier daily RPD limits.

## 2026-12-25 — AI Quota Longevity, Design Freeze & Real-Browser PWA Verification (`PR #6`, `6a0c3af`)

- **Model & Quota Audit (`audit_models.mjs` + live `v1beta` probe):** Measured real keys directly: Groq free tier enforces `100` RPD + `8,000` TPM across `qwen/qwen3.8-27b`, `allam-2-7b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b`; `gemini-3.5-flash-lite` runs ~`790 ms` via `generateContent` (`MINIMAL` thinking) vs `11.2 s` on `interactions.create`; `gemini-flash-lite-latest` (`1,246 ms`) and `gemini-3-flash-preview` (`1,430 ms`) run on `v1beta`.
- **Quota Budgeting Implementation (`004_ai_quota_budget.sql`):** Built `QuotaBudgetTracker` + `quotaRepo.ts` + `classifyBallPriority`, keeping `gemini-3.1-flash-lite` isolated for Moderation/Ask/G2, spreading Pool 2/3 across Key Moments (`45/45` Vitest PASS, `docker build` PASS `9.7s`).
- **Final Design Freeze & Live Verification (`https://krikbuzz-live-0dki.onrender.com`):** Applied `004_ai_quota_budget.sql` on Supabase, verified `gate:live` (`[20974..20978]` PASS), `gate:ws50` (`50/50` clients, `67ms` max spread, `454ms` max latency PASS), real headless Chrome HTTPS PWA offline mode (`swReady: true`, cached `127/4` reload + offline banner PASS), Desktop `1440×900` + Mobile `390×844` live E2E (`0` overflow, `0` console errors PASS), and live AI coverage (`26/88 = 29.5%` overall, `21/30 = 70.0%` Key Moments, steady-state `23/97 = 23.7%` Gemma while preserving Flash & Ask/Moderation reserve).
- **Seeded Credential Check:** Verified `admin@krikbuzz.demo` and `fan@krikbuzz.demo` rows exist in Supabase (`2026-12-24`); Render env holds different seeded passwords (`401` on local `.env` secrets), so production passwords remain safely isolated outside Git and E2E signed up a fresh fan (`Final Render Fan`).
