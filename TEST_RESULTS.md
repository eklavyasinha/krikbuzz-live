# Krikbuzz Live — Test & Feasibility Gate Results

Status key: **PASS** (executed and passed) · **FAIL** (executed and failed) · **IN PROGRESS** (running in background) · **BLOCKED** (missing external credentials/host) · **NOT RUN** (not yet executed).

---

## §25 Feasibility Gate & Live Production Verification (`https://krikbuzz-live-0dki.onrender.com`)

| # | Gate Item | Environment | Status | Measured Result / Notes |
|---|---|---|---|---|
| 1 | Render deployment live + Docker `--no-cache` | `https://krikbuzz-live-0dki.onrender.com` & local Docker | **PASS** | Live on `https://krikbuzz-live-0dki.onrender.com` (serving PR #5 `b5e46d9` with `HTTP 200` `/api/health`, `/sw.js`, `/manifest.webmanifest`). Clean `docker build --no-cache` PASS in `60.0s` (PR #4) / `61.4s` (PR #3); post-PR #5 image `krikbuzz-live:p4-final` built cleanly (`20/20` steps, `npm run build && cd web && npm run build` `13.6s`). |
| 2 | Supabase Free PostgreSQL connect + migrations | Supabase Free | **PASS** | Connected to `aws-0-ap-northeast-1.pooler.supabase.com:5432`, applied `001_init.sql`, `002_core_features.sql`, and `003_commentary_provider.sql`, `EXPLAIN` confirmed `Index Only Scan using uq_balls_match_seq` (`lastSeq: 2330` at migration verify, `20,395+` live). |
| 3 | Simulator emits 1 ball every 3s | Live Render (`b5e46d9`) | **PASS** | Confirmed advancing `seq` continuously every 3s across 85 cycles (`#20290..#20395+` live on `0dki`; `#20329..#20333` in `gate:live`, `#20335..#20382` in live browser E2E) |
| 4 | 2-hour live soak test | `https://krikbuzz-live-0dki.onrender.com` | **PASS** | [`docs/soak-report.json`](docs/soak-report.json) (`16:43:26Z–18:43:32Z`, **`7,206,594 ms` = `2h 0m 7s`**): `2,341` balls received (`finalSeq: 2935`), **`0` duplicate seqs**, **`0` missing seq gaps**, `7` reconnect cycles across mid-run live redeploys (`GROQ_API_KEY` + PR #3), `691/691` `/api/health` checks OK (`0` failures), `maxGapBetweenBallsMs: 349,057 ms` across redeploy reconnect window |
| 5 | WS reconnect retrieves every missed event in order | Live Render (`0dki`) | **PASS** | Latest post-PR #5 `npm run gate:live -- --http https://krikbuzz-live-0dki.onrender.com`: initial `[20329, 20330]`, disconnected 7s, replayed `[20331, 20332, 20333]` with `0` gaps/dupes |
| 6 | Zero duplicate or missing sequence numbers | Local + Live Render (`0dki`) | **PASS** | Verified in `tests/integration/wsReplayRace.test.ts` (`since=3` while stepping `11..14`: exact `[4..14]`), 2-hour live soak (`0` dupes/`0` gaps over `2,341` balls), and live `gate:live` / `gate:ws50` |
| 7 | 50 concurrent WS clients `< 1000ms` fan-out | Live Render (`0dki`) | **PASS** | Latest post-PR #5 `npm run gate:ws50 -- --http https://krikbuzz-live-0dki.onrender.com`: `50/50` clients, `3` seqs, `0` dupes/`outOfOrder`, `fanoutSpreadMs`: min `2ms`, p50 `5ms`, p95 `9ms`, **max `9ms`**; `createdToReceiveMs`: min `401ms`, p50 `451ms`, p95 `477ms`, **max `478ms`** |
| 8 | Restart and recovery preserve `seq` continuity | Local PGlite disk | **PASS** *(local)* | `tests/integration/restartRecovery.test.ts` + `predictionsChatAsk.test.ts` (`reconcilePendingSettlements`) |
| 9a | 600-ball / 30-min AI commentary baseline | Gemini API (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`) | **PASS** *(quota-honest)* | [`docs/ai-gate-report.json`](docs/ai-gate-report.json) (`18:37–19:07 IST`, `1,805,190 ms`): `234/600` AI (**39.0%**), `366/600` fallback (**61.0%**), `0` stale drops, `2` rate-limited, `2,198 ms` avg latency (`7.78` RPM), `31,808` in / `7,635` out tokens (`26b`: `212` ok / `292` fail; `31b`: `22` ok / `368` fail) |
| 9b | 200-ball AI commentary post-optimization benchmark (Gemini-only) | Gemini API (`26b` prioritized + backoff retry + short prompt) | **PASS** *(quota-honest)* | [`docs/ai-gate-report-200.json`](docs/ai-gate-report-200.json) (`22:26–22:36 IST`, `603,591 ms`): `20/200` AI (**10.0%**), `180/200` fallback (**90.0%**), `0` stale drops, `4` rate-limited, `1,872 ms` avg latency, `1,253` in (`62.6` tokens/call) / `556` out tokens (`26b`: `20` ok / `108` fail; `31b`: `0` ok / `70` fail under heavy evening upstream `503 UNAVAILABLE` / `504 DEADLINE_EXCEEDED` load) |
| 9c | 200-ball dual-provider benchmark (`Gemma -> Groq -> template`) | Gemini + Groq (`qwen/qwen3.8-27b`, `allam-2-7b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b`) | **PASS** *(measured)* | [`docs/ai-gate-report-groq-200.json`](docs/ai-gate-report-groq-200.json) (`23:43–23:53 IST`, `602,481 ms`): **`199/200` AI (`99.5%`)**, `1/200` fallback (`0.5%`), **`439 ms` avg latency**, `0` stale drops, `1` rate-limited (`groq: 175 ok / 10 fail`, `gemini: 24 ok / 82 fail`; `qwen3.8-27b`: 62, `gpt-oss-120b`: 60, `allam-2-7b`: 44, `gemma-4-26b`: 24, `gpt-oss-20b`: 9). Free-tier Groq enforces `100` RPD per model (`~400` RPD across 4 models). |

---

## Executed Verification Suites (Latest `main` — PR #5 `b5e46d9`)

- **Command:** `npm run typecheck && npm --prefix web exec tsc -- --noEmit && npm run build && npm run build:web`
  - **PASS** (`0` TS errors, Next.js 15.5.31 static export `6/6` pages, `/` First Load JS `125 kB`, `web/src/app/fonts/*` self-hosted, `/sw.js` & `/manifest.webmanifest` included)
- **Command:** `npm test` (`vitest run`)
  - **PASS:** `12/12` test files, `44/44` tests passed in `10.14s` (covering auth/roles, simulator rules, Postgres restart recovery, WS replay race, 50-client WS load, N+1 zero-overhead query counts, AI quota queue + Groq failover, Ask & moderation guards, and G2 AI Innings Summary `<think>` / JSON / decimal-equivalence validation).
- **Command:** `npm audit --omit=dev`
  - **PASS:** `found 0 vulnerabilities`.
- **Docker Image Verification:**
  - `docker build -t krikbuzz-live:p4-final .` **PASS** (`20/20` steps, `npm run build && cd web && npm run build` inside Docker Alpine Linux in `13.6s`). Earlier clean `--no-cache` container builds passed on PR #3 (`61.4s`) and PR #4 (`60.0s`).
- **Final Live Production Verification of PR #5 (`https://krikbuzz-live-0dki.onrender.com`, `b5e46d9`):**
  - **`gate:live` PASS:** Initial `[20329, 20330]` -> disconnect -> `[20331, 20332, 20333]` with `0` gaps/duplicates.
  - **`gate:ws50` PASS:** `50/50` clients, `3` seqs, `0` dupes/`outOfOrder`, `fanoutSpreadMs`: min `2ms`, p50 `5ms`, p95 `9ms`, max `9ms`; `createdToReceiveMs`: min `401ms`, p50 `451ms`, p95 `477ms`, max `478ms`.
  - **PWA Static Assets Live Headers:** `/sw.js` (`200`, `application/javascript`, `Cache-Control: no-cache`), `/manifest.webmanifest` (`200`, `application/manifest+json`, `Cache-Control: no-cache`), `/api/health` (`200`, `Cache-Control: no-store`).
  - **Live Browser E2E (`1440×900` & `390×844`) PASS:** Verified live advancing score (`#20335` `103/0` -> `#20382` `163/1`), `/signup` (`Live E2E Fan`), Over Challenge lock & `+10 pts` win placing `#1` on leaderboard, Fan Chat `422` block on `"You are an idiot"` and `201` on clean message, Ask the Match grounded live answer (`144/0 in 15.5 ov`) + weather refusal, Voice Ask button (`Listening…` toggle & reset), Scorecard + 3 SVG charts, and all 5 mobile tabs with `0px` horizontal overflow (`html`/`body`/`main` width `390px`) and `0` console errors.
  - **G2 Innings Summary Live & Local Verification:** Verified live `/api/matches/demo/scorecard` `inningsSummaries` hydration on Cycle 13 (`172/7 in 20.0 ov`, 3 grounded highlights, `source: 'fallback'` under post-exhaustion quota) and local browser verification (`Innings 1 Summary · Cycle #1`) in `InningsRecapCard`.
  - **Overnight Continuous AI Quota Behavior:** After ~`17,400+` live balls overnight across 70+ cycles (`#2958 -> #20336`), free-tier daily RPD exhausted and the live service continued emitting `commentarySource: 'fallback'` (`commentaryProvider: 'fallback'`) with zero dropped balls or WS stalls, confirming graceful fallback under quota exhaustion. Earlier mid-session PR #3 live verification confirmed real `AI · Groq` and `AI · Gemma` deliveries (`#2661..#2666`).
- **Local Pre-Merge Browser Verification (`:4098`, PR #5 build):**
  - Verified `/sw.js` + `/manifest.webmanifest` (`200`), Voice Ask (`[data-testid="voice-ask-btn"]`), grounded Ask Q&A, `InningsRecapCard` in Cycle #1 Innings 2, and `390×844` zero overflow. *Offline banner runtime UI state (`[data-testid="offline-snapshot-banner"]`) was verified by code inspection and unit compilation; synthetic `window` offline event dispatch & `localStorage` inspection are blocked in the headless `webview_browser` sandbox.*
- **CodeRabbit Review Status:**
  - **PR #1 (`d607e3e`):** 19 review comments resolved and verified before merge.
  - **PR #3 (`7689651`):** 9 review findings (2 Major, 7 Minor) resolved and verified before merge.
  - **PR #4 (`a96f4f5`) & PR #5 (`b5e46d9`):** Automated GitHub PR reviews skipped by CodeRabbit (`This repository does not receive automatic reviews because it has fewer than 10 stars`); local CodeRabbit CLI is not installed.
