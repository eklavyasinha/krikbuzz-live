# Krikbuzz Live — Test & Feasibility Gate Results

Status key: **PASS** (executed and passed) · **FAIL** (executed and failed) · **BLOCKED** (missing external credentials/host) · **NOT RUN** (not yet executed).

---

## §25 Feasibility Gate Ledger

| # | Gate Item | Environment | Status | Measured Result / Notes |
|---|---|---|---|---|
| 1 | Render deployment live | Render Free | **BLOCKED** | `Dockerfile` and `render.yaml` verified locally; awaiting Render Blueprint connect + `DATABASE_URL` |
| 2 | Supabase Free PostgreSQL connect + migrations | Supabase Free | **BLOCKED** | `DATABASE_URL` not yet populated in `.env`. Local PGlite migration + `EXPLAIN` verified (`Index Only Scan using uq_balls_match_seq`). |
| 3 | Simulator emits 1 ball every 3s | Local compiled server (`dist`) | **PASS** *(local)* | Verified `SIMULATOR_TICK_MS=3000` emitting monotonic `seq` 1..8 against local PGlite (`ws-load-50` + `verify-live`) |
| 4 | 2-hour soak test | Live Render URL | **BLOCKED** | `scripts/soak-test.ts` built & typechecked; awaiting live Render URL to start 2h background soak |
| 5 | WS reconnect retrieves every missed event in order | Local server & compiled `dist` | **PASS** *(local)* | `tests/integration/wsReplayRace.test.ts` + `scripts/verify-live.ts` (`disconnectAtSeq=5`, received `[6,7,8]` with 0 gaps/dupes) |
| 6 | Zero duplicate or missing sequence numbers | Local server & concurrent replay race | **PASS** *(local)* | Verified `since=3` while concurrently stepping `11..14`: exact `[4..14]` delivered |
| 7 | 50 concurrent WS clients `< 1000ms` fan-out | Local compiled server | **PASS** *(local)* / **BLOCKED** *(live)* | Local `ws-load-50`: 50 clients, 3 seqs, 0 dupes, `fanoutSpreadMs`: min `1ms`, p50 `2ms`, p95 `2ms`, max `2ms`; `createdToReceiveMs` max `7ms`. Live Render run blocked until deployed. |
| 8 | Restart and recovery preserve `seq` continuity | Local PGlite disk | **PASS** *(local)* | `tests/integration/restartRecovery.test.ts`: shut down after `seq=8`, restarted against same DB dir, resumed `9..12` with 0 dupes/gaps; lock mutual exclusion verified |
| 9 | 600-ball / 30-min AI commentary benchmark | Gemini / Gemma API | **BLOCKED** *(live)* | `GEMINI_API_KEY` missing in `.env`. Mock harness (`--mock --balls 20 --interval-ms 20`) passed (`20/20` reconciled: `2` AI + `18` fallback, 0 shutdown errors). |

---

## Executed Local Automated Suite (2026-12-24 18:19 IST)

- **Command:** `npm run typecheck && npm run build && npm test`
  - `tsc --noEmit`: **PASS** (0 errors)
  - `tsc` build: **PASS**
  - `vitest run`: **PASS** (`6/6` test files, `20/20` tests in `2.00s`):
    - `tests/unit/config.test.ts` (4/4)
    - `tests/unit/simulatorEngine.test.ts` (3/3)
    - `tests/unit/aiQueue.test.ts` (4/4)
    - `tests/integration/healthAndBalls.test.ts` (4/4)
    - `tests/integration/wsReplayRace.test.ts` (3/3)
    - `tests/integration/restartRecovery.test.ts` (2/2)
- **Command:** `npm run db:init` (local PGlite)
  - **PASS** (`001_init.sql` applied; `EXPLAIN` verified `Index Only Scan using uq_balls_match_seq`).
- **Command:** `npm audit --omit=dev`
  - **PASS** (`found 0 vulnerabilities` after upgrading `zod` to `^4.x`).
