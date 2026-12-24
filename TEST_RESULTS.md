# Krikbuzz Live — Test & Feasibility Gate Results

Status key: **PASS** (executed and passed) · **FAIL** (executed and failed) · **BLOCKED** (missing external credentials/host) · **NOT RUN** (not yet executed).

---

## §25 Feasibility Gate Ledger

| # | Gate Item | Environment | Status | Measured Result / Notes |
|---|---|---|---|---|
| 1 | Render deployment live | Render Free | **BLOCKED** | Public repo pushed (`eklavyasinha/krikbuzz-live`), `Dockerfile` + `render.yaml` ready; awaiting Render Blueprint deploy & env vars |
| 2 | Supabase Free PostgreSQL connect + migrations | Supabase Free | **PASS** | Connected to `aws-0-ap-northeast-1.pooler.supabase.com:5432`, applied `001_init.sql` & `002_core_features.sql`, seeded `demo`, `EXPLAIN` confirmed `Index Only Scan using uq_balls_match_seq` (`930ms` cold ping) |
| 3 | Simulator emits 1 ball every 3s | Local compiled server (`dist`) | **PASS** *(local)* | Verified `SIMULATOR_TICK_MS=3000` emitting monotonic `seq` 1..8 against local PGlite (`ws-load-50` + `verify-live`) |
| 4 | 2-hour soak test | Live Render URL | **BLOCKED** | `scripts/soak-test.ts` built & typechecked; awaiting live Render URL |
| 5 | WS reconnect retrieves every missed event in order | Local server & compiled `dist` | **PASS** *(local)* | `tests/integration/wsReplayRace.test.ts` + `scripts/verify-live.ts` (`disconnectAtSeq=5`, received `[6,7,8]` with 0 gaps/dupes) |
| 6 | Zero duplicate or missing sequence numbers | Local server & concurrent replay race | **PASS** *(local)* | Verified `since=3` while concurrently stepping `11..14`: exact `[4..14]` delivered |
| 7 | 50 concurrent WS clients `< 1000ms` fan-out | Local compiled server | **PASS** *(local)* / **BLOCKED** *(live)* | Local `ws-load-50`: 50 clients, 3 seqs, 0 dupes, `fanoutSpreadMs`: min `1ms`, p50 `2ms`, p95 `2ms`, max `2ms`; `createdToReceiveMs` max `7ms`. Live Render run blocked until deployed. |
| 8 | Restart and recovery preserve `seq` continuity | Local PGlite disk | **PASS** *(local)* | `tests/integration/restartRecovery.test.ts`: shut down after `seq=8`, restarted against same DB dir, resumed `9..12` with 0 dupes/gaps; lock mutual exclusion & prediction settlement recovery verified |
| 9 | 600-ball / 30-min AI commentary benchmark | Gemini API (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`) | **PASS** *(quota-honest)* | Measured in `docs/ai-gate-report.json` (`1,805,190 ms` / 30m 05s): `234/600` AI (**39.0%**), `366/600` deterministic fallback (**61.0%**), `0` stale drops, `2` rate-limited, `2,198 ms` avg AI latency (`7.78` observed AI RPM), `31,808` input / `7,635` output tokens (`gemma-4-26b-a4b-it`: `212` ok / `292` fail; `gemma-4-31b-it`: `22` ok / `368` fail due to upstream `503 UNAVAILABLE` & `504 DEADLINE_EXCEEDED` spikes) |

---

## Executed Local Automated Suite (Latest Run — Post-CodeRabbit Fixes)

- **Command:** `npm run typecheck && npm run build && npm run build:web`
  - `tsc --noEmit`: **PASS** (0 errors)
  - `tsc` backend build: **PASS**
  - Next.js 15.5.31 static export (`web/out`): **PASS** (`/` = `9.83 kB` / `116 kB` First Load JS, `/login` = `2.46 kB` / `109 kB`, `/signup` = `2.56 kB` / `109 kB`, zero lint/type errors)
- **Command:** `npm test` (`vitest run`)
  - **PASS:** `11/11` test files, `40/40` tests passed in `3.23s` across local PGlite + mock providers (covers unit engine, auth/roles/JWT, AI queue, Ask strict summary & player attribution guards, moderation idiom/URL-spam rules, prediction locking/10-3-0 scoring/settlement recovery, chat `(created_at, id)` pagination/empty-cursor handling, `409 SIMULATE_STEP_SKIPPED`, WS replay race & 50-client fan-out, restart recovery, and performance/security checks).
- **Live Gemini API Verification (`gemini-3.5-flash-lite`):**
  - Moderation benign & abusive tests: **PASS** (`m1` allowed `source: ai`; `m2` blocked `source: ai`)
  - Ask grounding & refusal tests: **PASS** (`a1` grounded exact score `6 runs`; `a2` refused tournament prediction)
- **Local Browser E2E Verification (`http://127.0.0.1:4095` against `dist/server/src/index.js` + `web/out`):**
  - **PASS** *(pre-final CSS/CodeRabbit polish)*: Authenticated fan & admin flows, live WS updates, scorecard/predictions/leaderboard/chat/Ask tabs verified with `0` console errors and `0` 5xx responses across `1440×900` desktop and `390×844` mobile viewports (mobile 5-tab bar updated afterward to 5 equal grid columns in `web/src/app/globals.css`, rebuilt & re-checked).
- **Command:** `npm run db:init` (Supabase Free PostgreSQL)
  - **PASS** (`001_init.sql` + `002_core_features.sql` applied; `EXPLAIN` verified `Index Only Scan using uq_balls_match_seq`)
- **Command:** `npm audit --omit=dev`
  - **PASS** (`found 0 vulnerabilities`)
