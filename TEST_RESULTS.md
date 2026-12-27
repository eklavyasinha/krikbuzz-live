# Krikbuzz Live — Verification & Gate Test Results

All statuses reflect direct measured execution (`PASS` | `FAIL` | `PARTIAL` | `DEFERRED`). No unexecuted or extrapolated numbers are claimed.

---

## 1. Local & Container Verification (`0e9470a` UI / `aef05b5` AI Pacing)

| Check | Command | Outcome | Measured Result |
|---|---|---|---|
| Server & Web Typecheck | `npm run typecheck && npm --prefix web exec tsc -- --noEmit` | **PASS** | `0` errors across backend and `web/` |
| Production Static + Server Build | `npm run build && npm run build:web` | **PASS** | Next.js `15.5.31` static export (`/` `23.1 kB`, First Load JS `129 kB`, `/login` `109 kB`, `/signup` `109 kB`) |
| Full Unit & Integration Suite | `npm test` (`vitest run`) | **PASS** | **`12/12` test files, `52/52` tests passed** in `5.47s` (`aef05b5`: adds PST reset `108/108` unlock, Groq rolling `20m` recovery, `20:00–22:00 IST` + walkthrough reserves, and unpaced Gemma duty-cycle verification) |
| Clean Container Build (`0e9470a`) | `docker build --no-cache` | **PASS** | `20/20` Docker build steps completed in **`52.8s`**, self-hosted `.woff2` fonts built network-free (`aef05b5` unchanged Dockerfile/deps) |
| Production Dependency Audit | `npm audit --omit=dev` | **PASS** | **`0` vulnerabilities** |

---

## 2. Live Production Gate & E2E Verification (`https://krikbuzz-live-0dki.onrender.com`, Commit `0e9470a`)

- **Health & T20 Innings Integrity (`/api/health`, `/api/matches/demo/scorecard`):** **PASS** — `{ "status": "ok", "db": "ok", "simulatorStatus": "running" }`; Innings 1 completed cleanly at **`20.0` overs** with every bowler capped strictly at **`<= 4.0` overs**.
- **Seeded Accounts & RBAC Contract (`0e9470a`):** **PASS**
  - `POST /api/auth/login` (`admin@krikbuzz.demo` / `KrikbuzzAdmin!26`) -> `200 OK` (`role: "admin"`)
  - `POST /api/auth/login` (`fan@krikbuzz.demo` / `KrikbuzzFan!26`) -> `200 OK` (`role: "fan"`)
  - `POST /api/matches/demo/simulate` -> `401` anonymous / `403` fan / `200` admin
- **Live Reconnect Replay Gate (`npm run gate:live -- --http https://krikbuzz-live-0dki.onrender.com` on `0e9470a`):** **PASS**
  - Disconnected after `58439, 58440` -> reconnected with `?since=58440` -> received exact contiguous deliveries `[58441, 58442, 58443]` with zero gaps or duplicates.
- **50-Client Live WebSocket Load Gate (`npm run gate:ws50 -- --http https://krikbuzz-live-0dki.onrender.com` on `0e9470a`):** **PASS**
  - `50/50` concurrent WebSocket clients connected (`wss://krikbuzz-live-0dki.onrender.com`), `3` complete broadcast sequences delivered, **`0` duplicates, `0` out-of-order deliveries**, fan-out spread `min: 5ms`, `p50: 5ms`, `p95: 6ms`, **`max: 6ms`** (`createdToReceiveMs`: `466–554ms`).
- **Live Browser E2E — Desktop (`1440×900`, `0e9470a`):** **PASS**
  - `0` console errors, `0` page errors, `0px` horizontal overflow (`1440px`).
  - Verified all 8 pre-submission audit fixes live: credible Win Prob (`MAR 71% / 29% BLZ` at `112/4` `11.1 ov`, `MAR 70% / 30% BLZ` at `141/5` `14.5 ov`), dynamic IST date (`26 Dec 2026`), immediate `Live` WS indicator across initial load / `/login` / `/signup -> Back to Match`, fielded caught dismissals (`c Sahil Chatterjee b Harish Gowda`, `c Prashant Prabhu b Raghav Krishnan`, `c Tanmay Iyengar b Nitin Murthy`), over-break `Last Over · Bowler` summary (`Tushar Kamath 0-25 (3.0) · Econ 8.33` at `12.0 ov`), active `* in progress` chart labels clearing on over completion, clickable guest Ask chips (`Sign in as a fan to ask: ...`), clean non-jargon Auth/Ask copy (zero `PostgreSQL`/`WebSocket` references), compact empty Chat (`45px`) & Leaderboard (`165.88px`) states, `0` stuck `"Generating commentary"` shimmers, and `0` truncated commentary lines.
- **Live Browser E2E — Mobile (`390×844`, `0e9470a`):** **PASS**
  - `0` console errors, `0` page errors, `0px` horizontal overflow settled across all 5 bottom navigation tabs (`Live`, `Scorecard`, `Predict`, `Chat`, `Ask`), compact `164.75px` empty Leaderboard, interactive guest Ask prompt + `Sign In to Ask` flow, and zero stuck shimmers.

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

## 4. AI Coverage Measurements (Benchmarks + Live Production)

| Measurement Run | Dataset / Window | Overall AI % | Key-Moment AI % | Avg AI Latency | Breakdown / Notes |
|---|---|---|---|---|---|
| **Baseline Single-Provider Benchmark** (`docs/ai-gate-report.json`) | 600 balls / 30 min (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`) | `39.0%` (`234/600`) | — | `2,198 ms` | `26b`: `212/504`, `31b`: `22/390`; upstream `503`/`504` spikes caused `61.0%` fallback |
| **Peak-Spike Single-Provider Benchmark** (`docs/ai-gate-report-200.json`) | 200 balls | `10.0%` (`20/200`) | — | `1,872 ms` | Proved single provider bottleneck under `503` load |
| **Dual-Provider Benchmark** (`docs/ai-gate-report-groq-200.json`) | 200 balls (`Gemma` + `Groq`) | **`99.5%` (`199/200`)** | — | **`439 ms`** | `groq: 175`, `gemini: 24`, `fallback: 1` |
| **Live 200-Ball Window — IST Evening (`8ddedf8`)** | `/api/health` + DB (`seq 54187..54386`, `649s` uptime) | **`43.5%` (`87/200`)** | **`96.2%` (`76/79`)** | **`1,451 ms`** | `flash-lite: 35`, Groq `38`, `gemma-26b: 12`, `openrouter: 2`, `fallback: 113` |
| **Live 200-Ball Window — 27 Dec Pre-Fix (`14:36 IST`)** | `/api/health` (`uptime 52,828s`) | `3.0%` (`6/200`) | `4.9%` (`4/82`) | `1,322 ms` | Pre-reset `flash-lite` shrunk permanently (`108/108`), Groq `8.2–12.9h` rolling locks, Gemma `90s` circuit lockouts (`4` attempts/6m) |
| **Live 10-Min Catch-Up Window (`338ed49`, `14:55 IST`)** | `/api/health` (`uptime 670s`, `seq 76250`) | `26.5%` (`53/200`) | **`51.2%` (`42/82`)** | `1,058 ms` | Unlocked `flash-lite` (`25/25`, `375` left), `groq` (`13` wins across rolling limits), `gemma-26b` (`18` wins) |
| **Live 17-Min Final Steady-State (`aef05b5`, `15:42 IST`)** | `/api/health` (`uptime 1033s`, `seq 77166`) | **`30.0%` (`60/200`)** | **`34.6%` (`28/81`)** | `1,381 ms` | `91/311` (`29.3%`) overall & `45/134` (`33.6%`) Key Moments in 16m (`gemma-26b: 86`, `flash-lite: 4`, `openrouter: 1`); preserves **`361/400` Flash-Lite**, **`6/16` Preview**, **`19/40` OpenRouter (`36/50` real)**, **Groq `63/42/40/40`** for `20:00–22:00 IST` + walkthrough |
| **Previous Live 200-Ball Window (`0e9470a`, `23:52 IST`)** | `/api/health` + DB (`seq 58433..58632`) | `7.0%` (`14/200`) | `11.1%` (`9/81`) | `992 ms` | Late-night Dec 26 depleted window (`0` truncations) |
