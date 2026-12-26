# Krikbuzz Live — Verification & Gate Test Results

All statuses reflect direct measured execution (`PASS` | `FAIL` | `PARTIAL` | `DEFERRED`). No unexecuted or extrapolated numbers are claimed.

---

## 1. Local & Container Verification (`8ddedf8`)

| Check | Command | Outcome | Measured Result |
|---|---|---|---|
| Server & Web Typecheck | `npm run typecheck && npm --prefix web exec tsc -- --noEmit` | **PASS** | `0` errors across backend and `web/` |
| Production Static + Server Build | `npm run build && npm run build:web` | **PASS** | Next.js `15.5.31` static export (`/` `22.3 kB`, First Load JS `129 kB`, `/login` `109 kB`, `/signup` `109 kB`) |
| Full Unit & Integration Suite | `npm test` (`vitest run`) | **PASS** | **`12/12` test files, `51/51` tests passed** in `5.37s` (adds IST-weighted day curve, `08:00 UTC` PST reset cap recovery, Key-Moment failover under Gemma `circuit_open`, validation-miss isolation & client `liveScorecard` atomic sync) |
| Clean Container Build (`8d77f53`) | `docker build --no-cache` | **PASS** | `20/20` Docker build steps completed in **`52.4s`**, self-hosted `.woff2` fonts built network-free (`8ddedf8` unchanged Dockerfile/deps) |
| Production Dependency Audit | `npm audit --omit=dev` | **PASS** | **`0` vulnerabilities** |

---

## 2. Live Production Gate & E2E Verification (`https://krikbuzz-live-0dki.onrender.com`, Commits `8d77f53` / `8ddedf8`)

- **Health & T20 Innings Integrity (`/api/health`, `/api/matches/demo/scorecard`):** **PASS** — `{ "status": "ok", "db": "ok", "simulatorStatus": "running" }`; Innings 1 completed cleanly at **`20.0` overs** with every bowler capped strictly at **`<= 4.0` overs**.
- **Seeded Accounts & RBAC Contract (`8ddedf8`):** **PASS**
  - `POST /api/auth/login` (`admin@krikbuzz.demo` / `KrikbuzzAdmin!26`) -> `200 OK` (`role: "admin"`)
  - `POST /api/auth/login` (`fan@krikbuzz.demo` / `KrikbuzzFan!26`) -> `200 OK` (`role: "fan"`)
  - `POST /api/matches/demo/simulate` -> `401` anonymous / `403` fan / `200` admin
- **Live Reconnect Replay Gate (`npm run gate:live -- --http https://krikbuzz-live-0dki.onrender.com` on `8ddedf8`):** **PASS**
  - Disconnected after `54186, 54187` -> reconnected with `?since=54187` -> received exact contiguous deliveries `[54188, 54189, 54190]` with zero gaps or duplicates.
- **50-Client Live WebSocket Load Gate (`npm run gate:ws50 -- --http https://krikbuzz-live-0dki.onrender.com` on `8ddedf8`):** **PASS**
  - `50/50` concurrent WebSocket clients connected (`wss://krikbuzz-live-0dki.onrender.com`), `3` complete broadcast sequences delivered, **`0` duplicates, `0` out-of-order deliveries**, fan-out spread `min: 12ms`, `p50: 69ms`, `p95: 76ms`, **`max: 76ms`** (`createdToReceiveMs`: `min: 465ms`, `p50: 481ms`, `p95: 511ms`, `max: 583ms`).
- **Live Browser E2E — Desktop (`1440×900`, `8d77f53`):** **PASS**
  - `0` console errors, `0px` horizontal overflow (`1440px`).
  - Zero-lag tick synchronization verified live across Hero, P'ship ribbon, Crease Batters, Bowling Attack, Top Timeline (`2.1`, `2.2`, `2.4 ov`), Scorecard Innings 2 Header & tables, Momentum/Worm charts (`3.4`, `3.5`, `4.0`, `4.2 ov`), and Sticky Mini-Scorebar (`4.4 ov`, `8.4 ov`).
  - Verified `/login` (`fan@krikbuzz.demo` -> `Demo Fan`), Ask the Match (`200` grounded answer matching live `59/2 (8.0 ov)`), moderated chat abuse rejection (`422` `[FILTERED] · Blocked by local abuse filter`), and Over Challenge `+10 pts` settlement on Leaderboard.
- **Live Browser E2E — Mobile (`390×844`):** **PASS**
  - `0` console errors, `0px` horizontal overflow across all 5 bottom navigation tabs (`Live`, `Scorecard`, `Predict`, `Chat`, `Ask`), synchronized `2.0 -> 2.1 -> 2.2 -> 3.2 -> 4.1 -> 6.1 -> 6.5 ov` panel transitions, flush sticky mini-scorebar (`↑ Scoreboard`).

---

## 3. Earlier Continuous Stability & Offline Gates

- **2-Hour Live Soak Test (`docs/soak-report.json`, against `https://krikbuzz-live-0dki.onrender.com`):** **PASS**
  - Duration: `7,206,594 ms` (`2h 0m 7s`)
  - Total deliveries received: **`2,341`** (`finalSeq: 2935`)
  - `duplicateSeqs`: **`0`**, `missingSeqGaps`: **`0`**
  - Auto-reconnect cycles survived across live mid-run Render redeploys: **`7`**
  - `/api/health` checks during soak: **`691/691` (`0` failures)**
- **PWA Offline Scorecard Verification (`PR #6` / `6a0c3af` — Unchanged):** **PASS**
  - Verified in headless Chrome over HTTPS on `https://krikbuzz-live-0dki.onrender.com`: `swReady: true`, offline reload rendered cached `localStorage` scorecard (`127/4`) + offline banner while `/api/*` and `/ws*` stayed network-only.
- **CodeRabbit PR Reviews:** **PARTIAL**
  - PR #1 (`19` findings) and PR #3 (`9` findings) reviewed via CodeRabbit MCP and resolved prior to merge.
  - PR #4, PR #5, PR #6 remote reviews skipped automatically by CodeRabbit (`repository has < 10 stars`); local CodeRabbit CLI is not installed on the build host.

---

## 4. AI Coverage Measurements (Benchmarks + Live Production `8ddedf8`)

| Measurement Run | Dataset / Window | Overall AI % | Key-Moment AI % | Avg AI Latency | Breakdown / Notes |
|---|---|---|---|---|---|
| **Baseline Single-Provider Benchmark** (`docs/ai-gate-report.json`) | 600 balls / 30 min (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`) | `39.0%` (`234/600`) | — | `2,198 ms` | `26b`: `212/504`, `31b`: `22/390`; upstream `503`/`504` spikes caused `61.0%` fallback |
| **Peak-Spike Single-Provider Benchmark** (`docs/ai-gate-report-200.json`) | 200 balls | `10.0%` (`20/200`) | — | `1,872 ms` | Proved single provider bottleneck under `503` load |
| **Dual-Provider Benchmark** (`docs/ai-gate-report-groq-200.json`) | 200 balls (`Gemma` + `Groq`) | **`99.5%` (`199/200`)** | — | **`439 ms`** | `groq: 175`, `gemini: 24`, `fallback: 1` |
| **Live Production 200-Ball Window (`8ddedf8`)** | `/api/health` + DB (`seq 54187..54386`, `649s` uptime) | **`43.5%` (`87/200`)** | **`96.2%` (`76/79`)** | **`1,451 ms`** (race winner; wall `1,970 ms`) | `flash-lite: 35`, `groq/gpt-oss-120b: 16`, `groq/gpt-oss-20b: 14`, `gemma-26b: 12`, `groq/allam-2-7b: 8`, `openrouter: 2`, `fallback: 113`; Gemma `circuit_open` during majority of run (`34.1%` success); `flash-lite` (`331`), `groq` (`39/40/32`), & `openrouter` (`9`) preserved cleanly for remaining evening/morning hours |
| **Previous Live 200-Ball Window (`8d77f53`)** | `/api/health` + DB (`seq 30427..30626`) | `36.0%` (`72/200`) | `83.3%` (`65/78`) | `1,125 ms` | Pre-IST-weighting / pre-PST-reset fix |
| **Pre-Fix Regressed Window (26 Dec `14:37 IST`)** | `/api/health` (`uptime ~14.7h`) | `4.5%` (`9/200`) | `7.8%` (`6/77`) | — | Caused by `dailyLimit: 7` PST-reset shrink on Flash-Lite + UTC linear pacing starvation |
