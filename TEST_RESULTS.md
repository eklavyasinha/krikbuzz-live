# Krikbuzz Live — Test & Feasibility Gate Results

Status key: **PASS** (executed and passed) · **FAIL** (executed and failed) · **IN PROGRESS** (running in background) · **BLOCKED** (missing external credentials/host) · **NOT RUN** (not yet executed).

---

## §25 Feasibility Gate & Live Production Verification (`https://krikbuzz-live-0dki.onrender.com`)

| # | Gate Item | Environment | Status | Measured Result / Notes |
|---|---|---|---|---|
| 1 | Render deployment live + Docker `--no-cache` | `https://krikbuzz-live-0dki.onrender.com` & local Docker | **PASS** | Initial font fix deployed at `ee03bf1` (`HTTP 200` `/api/health`, `/api/matches` live). Clean local `docker build --no-cache` with Priority 2 UI + Priority 3 AI changes **PASS** in `61.4s` (`21/21` steps, 9 self-hosted `.woff2` bundled, zero Google Font downloads). Live Render redeploy triggered on merge to `main`. |
| 2 | Supabase Free PostgreSQL connect + migrations | Supabase Free | **PASS** | Connected to `aws-0-ap-northeast-1.pooler.supabase.com:5432`, applied `001_init.sql` & `002_core_features.sql`, `EXPLAIN` confirmed `Index Only Scan using uq_balls_match_seq` (`930ms` cold ping) |
| 3 | Simulator emits 1 ball every 3s | Live Render (`ee03bf1`) | **PASS** | Confirmed advancing `seq` every 3s (`#545..#549` in `gate:live`; `#604..#607` in live browser E2E) |
| 4 | 2-hour live soak test | `https://krikbuzz-live-0dki.onrender.com` | **IN PROGRESS** | `scripts/soak-test.ts` started in background against `https://krikbuzz-live-0dki.onrender.com` (`docs/soak-report.json`); running continuously (15-min reconnect cycles + 10s health probes) |
| 5 | WS reconnect retrieves every missed event in order | Live Render (`0dki`) | **PASS** | `npm run gate:live -- --http https://krikbuzz-live-0dki.onrender.com`: initial `[545, 546]`, disconnected 7s, replayed `[547, 548, 549]` with `0` gaps/dupes |
| 6 | Zero duplicate or missing sequence numbers | Local + Live Render (`0dki`) | **PASS** | Verified in `tests/integration/wsReplayRace.test.ts` (`since=3` while stepping `11..14`: exact `[4..14]`) and live `gate:live` / `gate:ws50` (`0` dupes, `0` out-of-order) |
| 7 | 50 concurrent WS clients `< 1000ms` fan-out | Live Render (`0dki`) | **PASS** | `npm run gate:ws50 -- --http https://krikbuzz-live-0dki.onrender.com`: `50/50` clients, `3` seqs, `0` dupes/`outOfOrder`, `fanoutSpreadMs`: min `3ms`, p50 `5ms`, p95 `14ms`, max `14ms`; `createdToReceiveMs`: min `373ms`, p50 `388ms`, p95 `417ms`, max `417ms` |
| 8 | Restart and recovery preserve `seq` continuity | Local PGlite disk | **PASS** *(local)* | `tests/integration/restartRecovery.test.ts` + `predictionsChatAsk.test.ts` (`reconcilePendingSettlements`) |
| 9a | 600-ball / 30-min AI commentary baseline | Gemini API (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`) | **PASS** *(quota-honest)* | [`docs/ai-gate-report.json`](docs/ai-gate-report.json) (`18:37–19:07 IST`, `1,805,190 ms`): `234/600` AI (**39.0%**), `366/600` fallback (**61.0%**), `0` stale drops, `2` rate-limited, `2,198 ms` avg latency (`7.78` RPM), `31,808` in / `7,635` out tokens (`26b`: `212` ok / `292` fail; `31b`: `22` ok / `368` fail) |
| 9b | 200-ball AI commentary post-optimization benchmark (Gemini-only) | Gemini API (`26b` prioritized + backoff retry + short prompt) | **PASS** *(quota-honest)* | [`docs/ai-gate-report-200.json`](docs/ai-gate-report-200.json) (`22:26–22:36 IST`, `603,591 ms`): `20/200` AI (**10.0%**), `180/200` fallback (**90.0%**), `0` stale drops, `4` rate-limited, `1,872 ms` avg latency, `1,253` in (`62.6` tokens/call) / `556` out tokens (`26b`: `20` ok / `108` fail; `31b`: `0` ok / `70` fail under heavy evening upstream `503 UNAVAILABLE` / `504 DEADLINE_EXCEEDED` load) |
| 9c | 200-ball dual-provider benchmark (`Gemma -> Groq -> template`) | Gemini + Groq (`qwen/qwen3.8-27b`, `allam-2-7b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b`) | **PASS** *(measured)* | [`docs/ai-gate-report-groq-200.json`](docs/ai-gate-report-groq-200.json) (`23:43–23:53 IST`, `602,481 ms`): **`199/200` AI (`99.5%`)**, `1/200` fallback (`0.5%`), **`439 ms` avg latency**, `0` stale drops, `1` rate-limited (`groq: 175 ok / 10 fail`, `gemini: 24 ok / 82 fail`; `qwen3.8-27b`: 62, `gpt-oss-120b`: 60, `allam-2-7b`: 44, `gemma-4-26b`: 24, `gpt-oss-20b`: 9). Free-tier Groq enforces `100` RPD per model (`~400` RPD across 4 models). |

---

## Executed Verification Suites (Latest Run on `feat/broadcast-ui-groq-chain` Branch)

- **Command:** `npm run typecheck && npm run build && npm run build:web`
  - **PASS** (`0` TS errors, Next.js 15.5.31 static export `6/6` pages, `/` First Load JS `123 kB`, `web/src/app/fonts/*` self-hosted)
- **Command:** `npm test` (`vitest run`)
  - **PASS:** `11/11` test files, `42/42` tests passed in `4.36s` (including Gemini `503` -> Groq `llama-3.1-8b-instant` failover + `GROQ_API_KEY` absent graceful degradation in `tests/unit/aiQueue.test.ts`, migration `003_commentary_provider.sql`, plus `currentPartnership` / `lastWicket` / `computeWinProbability` bounds in `tests/unit/predictionAndStats.test.ts`)
- **Clean Local Docker Verification (`docker build --no-cache`):**
  - **PASS:** Re-verified clean `--no-cache` build on `feat/broadcast-ui-groq-chain` (`krikbuzz-live:broadcast-final`, `21/21` steps, `61.3s`, zero network font downloads).
- **Broadcast Lower-Third Redesign Visual & Interactive Browser E2E (`http://127.0.0.1:4098`):**
  - **Desktop `1440×900` PASS:** `0` console errors, `0px` horizontal overflow; verified `/login` split showcase (`fan@krikbuzz.demo`), live broadcast Hero diagonal team split, Win Probability estimate bar, Partnership/Last-Wicket & Crease SR/Econ mini-bars, Last-10-Overs Momentum + Manhattan & Worm charts, Broadcast Timeline, Over Challenge lock & `+3 pts` auto-settlement -> `#1` Leaderboard update, clean Fan Chat (`201`) + abused Fan Chat moderation (`422` `[FILTERED]` notice).
  - **Mobile `390×844` PASS:** `0` console errors, `0px` horizontal overflow (`390px` viewport), two-row Hero team matchup with zero truncation/overlap, all 12 `Recent 12 Balls` chips visible in a single unclipped row, opaque sticky `.mini-scorebar` pinned cleanly at `y = 54px` under `.topbar`, all 5 bottom navigation tabs (`Live`, `Scorecard`, `Predict`, `Chat`, `Ask`), and verified compact header fitting `Sign Up` comfortably at `x <= 380px`.
- **Groq Failover Live Benchmark (200 balls):**
  - **PASS (`99.5%` AI coverage):** [`docs/ai-gate-report-groq-200.json`](docs/ai-gate-report-groq-200.json) measured `199/200` AI (`groq: 175`, `gemini: 24`), `1/200` fallback (`0.5%`), `439 ms` avg latency across `10m 02s`. Supabase migration `003_commentary_provider.sql` applied cleanly (`npm run db:init`).
- **CodeRabbit PR #3 Review Findings:**
  - All 9 CodeRabbit threads (2 Major, 7 Minor) addressed: explicit `AI_COMMENTARY_PROVIDER` handling in `gate-ai-benchmark.ts` and `aiQueue.test.ts`, health-aware single-provider transient retry preference in `queue.ts`, `all-out` / `innings_break` innings cap in `computeWinProbability`, partial over indicator in `BallFeed.tsx`, independent rank-move expiry timer in `Leaderboard.tsx`, reduced-motion support for `.momentum-bar-fill`, session-guarded prediction settlement banner in `PredictionsPanel.tsx`, and completed-match team wing role labels in `Scoreboard.tsx`.
- **Live Render Browser E2E (`https://krikbuzz-live-0dki.onrender.com`, prior `main` `9a73233`):**
  - **PASS:** Verified live WS score advance (`151/4` -> `160/4`), `/signup` (`201`), `/login` (`200`), prediction lock (`201`) + auto-scoring (`+3 pts`) & leaderboard update, moderated chat (`422` block on abuse, `201` on clean message), Ask grounded answer & weather refusal, Scorecard tables, `0` console errors, `0` 5xx errors; REST verified `POST /api/matches/demo/simulate` `401` (unauth) and `403` (fan).
- **Gemini `3.1-flash-lite` Check:**
  - Verified `models/gemini-3.1-flash-lite` exists on API key (`878 ms` vs `4,445 ms` on `gemini-3.5-flash-lite`) and passes Chat Moderation + Ask Match phrasing.
