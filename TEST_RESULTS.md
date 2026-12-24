# Krikbuzz Live — Test & Feasibility Gate Results

Status key: **PASS** (executed and passed) · **FAIL** (executed and failed) · **BLOCKED** (missing external credentials/host) · **IN PROGRESS** (running in background) · **NOT RUN** (not yet executed).

---

## §25 Feasibility Gate Ledger

| # | Gate Item | Environment | Status | Measured Result / Notes |
|---|---|---|---|---|
| 1 | Render deployment live | Render Free | **BLOCKED** | Public repo pushed (`eklavyasinha/krikbuzz-live`), `Dockerfile` + `render.yaml` ready; awaiting Render Blueprint deploy |
| 2 | Supabase Free PostgreSQL connect + migrations | Supabase Free | **PASS** | Connected to `aws-0-ap-northeast-1.pooler.supabase.com:5432`, applied `001_init.sql`, seeded `demo`, `EXPLAIN` confirmed `Index Only Scan using uq_balls_match_seq` (`930ms` cold ping) |
| 3 | Simulator emits 1 ball every 3s | Local compiled server (`dist`) | **PASS** *(local)* | Verified `SIMULATOR_TICK_MS=3000` emitting monotonic `seq` 1..8 against local PGlite (`ws-load-50` + `verify-live`) |
| 4 | 2-hour soak test | Live Render URL | **BLOCKED** | `scripts/soak-test.ts` built & typechecked; awaiting live Render URL |
| 5 | WS reconnect retrieves every missed event in order | Local server & compiled `dist` | **PASS** *(local)* | `tests/integration/wsReplayRace.test.ts` + `scripts/verify-live.ts` (`disconnectAtSeq=5`, received `[6,7,8]` with 0 gaps/dupes) |
| 6 | Zero duplicate or missing sequence numbers | Local server & concurrent replay race | **PASS** *(local)* | Verified `since=3` while concurrently stepping `11..14`: exact `[4..14]` delivered |
| 7 | 50 concurrent WS clients `< 1000ms` fan-out | Local compiled server | **PASS** *(local)* / **BLOCKED** *(live)* | Local `ws-load-50`: 50 clients, 3 seqs, 0 dupes, `fanoutSpreadMs`: min `1ms`, p50 `2ms`, p95 `2ms`, max `2ms`; `createdToReceiveMs` max `7ms`. Live Render run blocked until deployed. |
| 8 | Restart and recovery preserve `seq` continuity | Local PGlite disk | **PASS** *(local)* | `tests/integration/restartRecovery.test.ts`: shut down after `seq=8`, restarted against same DB dir, resumed `9..12` with 0 dupes/gaps; lock mutual exclusion verified |
| 9 | 600-ball / 30-min AI commentary benchmark | Gemini API (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`) | **IN PROGRESS** | 5-ball smoke test **PASS** (`2/5` AI on `gemma-4-26b-a4b-it` avg `1544ms`, `3/5` fallback on `503` spike); full 600-ball / 30-min benchmark running in background (`docs/ai-gate-report.json`) |

---

## Executed Local Automated Suite (2026-12-24 18:44 IST)

- **Command:** `npm run typecheck && npm run build && npm test`
  - `tsc --noEmit`: **PASS** (0 errors)
  - `tsc` build: **PASS**
  - `vitest run`: **PASS** (`10/10` test files, `34/34` tests in `2.95s` across local PGlite + mock providers)
- **Live Gemini API Verification (`gemini-3.5-flash-lite`):**
  - Moderation benign & abusive tests: **PASS** (`m1` allowed `source: ai`; `m2` blocked `source: ai`)
  - Ask grounding & refusal tests: **PASS** (`a1` grounded exact score `6 runs`; `a2` refused tournament prediction)
- **Command:** `npm run db:init` (Supabase Free PostgreSQL)
  - **PASS** (`001_init.sql` + `002_core_features.sql` applied; `EXPLAIN` verified `Index Only Scan using uq_balls_match_seq`)
- **Command:** `npm audit --omit=dev`
  - **PASS** (`found 0 vulnerabilities`)
