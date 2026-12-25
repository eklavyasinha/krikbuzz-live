# Krikbuzz Live — Verification & Gate Test Results

All statuses reflect direct measured execution (`PASS` | `FAIL` | `PARTIAL` | `DEFERRED`). No unexecuted or extrapolated numbers are claimed.

---

## 1. Local & Container Verification (Audit-Fix Build `0b69575` + `ballRepo` Duplicate Guard)

| Check | Command | Outcome | Measured Result |
|---|---|---|---|
| Server & Web Typecheck | `npm run typecheck && npm --prefix web exec tsc -- --noEmit` | **PASS** | `0` errors across backend and `web/` |
| Production Static + Server Build | `npm run build && npm run build:web` | **PASS** | Next.js `15.5.31` static export (`/` `19.4 kB`, First Load JS `126 kB`, `/login` `109 kB`, `/signup` `109 kB`) |
| Full Unit & Integration Suite | `npm test` (`vitest run`) | **PASS** | **`12/12` test files, `48/48` tests passed** in `5.56s` (includes 25-cycle `<= 4.0` bowler-cap & `<= 120` legal-ball tests, legacy deploy-overlap recovery, DB duplicate-ball rejection, strike-change commentary validation, and complete-sentence recap validation) |
| Clean Container Build (`0b69575`) | `docker build --no-cache` | **PASS** | `20/20` Docker build steps completed in **`50.4s`**, self-hosted `.woff2` fonts built network-free |
| Production Dependency Audit | `npm audit --omit=dev` | **PASS** | **`0` vulnerabilities** |

---

## 2. Live Production Gate & E2E Verification (`https://krikbuzz-live-0dki.onrender.com`, Commit `0b69575`)

- **Health & T20 Innings Integrity (`/api/health`, `/api/matches/demo/scorecard`):** **PASS** — `{ "status": "ok", "db": "ok", "simulatorStatus": "running" }`; Cycle 117 Innings 1 completed cleanly at exact **`20.0` overs (`120` legal balls)** with every bowler capped strictly at **`<= 4.0` overs (`24` legal balls)**: `Raghav Krishnan (4.0)`, `Sahil Chatterjee (4.0)`, `Nitin Murthy (4.0)`, `Harish Gowda (3.0)`, `Faizan Merchant (2.0)`, `Sujay Shenoy (2.0)`, `Tushar Kamath (1.0)`.
- **Seeded Accounts & RBAC Contract:** **PASS**
  - `POST /api/auth/login` (`admin@krikbuzz.demo` / `KrikbuzzAdmin!26`) -> `200 OK` (`role: "admin"`)
  - `POST /api/auth/login` (`fan@krikbuzz.demo` / `KrikbuzzFan!26`) -> `200 OK` (`role: "fan"`)
  - `POST /api/matches/demo/simulate` (`{"action":"resume"}`) -> `401` anonymous / `403` fan / `200` admin
- **Live Reconnect Replay Gate (`npm run gate:live -- --http https://krikbuzz-live-0dki.onrender.com`):** **PASS**
  - Disconnected after `28267, 28268` -> reconnected with `?since=28268` -> received exact contiguous deliveries `[28269, 28270, 28271]` with zero gaps or duplicates.
- **50-Client Live WebSocket Load Gate (`npm run gate:ws50 -- --http https://krikbuzz-live-0dki.onrender.com`):** **PASS**
  - `50/50` concurrent WebSocket clients connected (`wss://krikbuzz-live-0dki.onrender.com`), `3` complete broadcast sequences delivered, **`0` duplicates, `0` out-of-order deliveries**, fan-out spread `min: 6ms`, `p50: 7ms`, `p95: 21ms`, **`max: 21ms`** (`createdToReceiveMs`: `min: 494ms`, `p50: 510ms`, `p95: 578ms`, `max: 578ms`).
- **Live Browser E2E — Desktop (`1440×900`):** **PASS**
  - `0` console errors, `0px` horizontal overflow.
  - Verified venue (`Arabian Sea Oval (Demo)`), toss, date (`25 Dec 2026`), SVG `MAR`/`BLZ` club crests, subdued dark-ink `Sign Up` CTA, identical `seq`-synced values across Hero (`51/0`, `4.3 ov`, `Need 155 off 93 balls`), Broadcast Timeline (`4.3 · 51/0`), Recent Strip (`2`), and Sticky Mini-Scorebar (`BLZ 87/2 (8.5) · CRR 9.85 · Need 119 (67b)`).
  - Verified strict tab isolation (`Scorecard & Charts` owns tables/charts/recaps; returning to `Ball-by-Ball` shows only Broadcast Timeline with zero tables/charts bleed), zero `"Fallback"` / `"AI · ..."` / `"Computed Recap"` / `"shown:"` / `title="Model:"` plumbing, clean momentum axis labels (`I1·18..I2·7`), state-aware Over Challenge/Leaderboard copy, balanced Ask preview + telemetry cards, and `Demo Fan` login -> Ask -> Sign Out.
- **Live Browser E2E — Mobile Incognito (`390×844`):** **PASS**
  - `0` console errors, `0px` horizontal overflow (`390px`) across all 5 tabs (`Live`, `Scorecard`, `Predict`, `Chat`, `Ask`), all 12 recent balls fitting inside card even with four extras (`1wd`/`1nb`), `0px` flush sticky mini-scorebar gap below `54px` header, single-line mobile sticky score, exact `20.0` Inn 1 / `<= 4.0` bowler overs, all 6 Scorecard Batting columns visible, and `0` tab bleed.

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

## 4. AI Coverage Measurements (Benchmarks + Live Production `0b69575`)

| Measurement Run | Dataset / Window | Overall AI % | Key-Moment AI % | Avg AI Latency | Breakdown / Notes |
|---|---|---|---|---|---|
| **Baseline Single-Provider Benchmark** (`docs/ai-gate-report.json`) | 600 balls / 30 min (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`) | `39.0%` (`234/600`) | — | `2,198 ms` | `26b`: `212/504`, `31b`: `22/390`; upstream `503`/`504` spikes caused `61.0%` fallback |
| **Peak-Spike Single-Provider Benchmark** (`docs/ai-gate-report-200.json`) | 200 balls | `10.0%` (`20/200`) | — | `1,872 ms` | Proved single provider bottleneck under `503` load |
| **Dual-Provider Benchmark** (`docs/ai-gate-report-groq-200.json`) | 200 balls (`Gemma` + `Groq`) | **`99.5%` (`199/200`)** | — | **`439 ms`** | `groq: 175`, `gemini: 24`, `fallback: 1` |
| **Live Production Boot Window (`0b69575`)** | `/api/health` (`recentWindow` after `80s`) | **`33.3%` (`8/24`)** | **`100%` (`7/7`)** | **`1,018 ms`** (race winner) | `7` raced balls, `27` parallel calls across `gemma-4-26b-a4b-it`, `gemini-3.5-flash-lite`, `groq` (`gpt-oss-20b`, `allam-2-7b`, `qwen3.8-27b`), `openrouter` (`nemotron-3.5-lightning:free`); `0` post-`0b69575` strike/factual slips (`0/8` sampled) |
| **Live Production 200-Ball DB Window (`0b69575`)** | Supabase `balls` (`seq 28079..28278`) | `12.5%` (`25/200`) | `16.0%` (`19/119`) | — | Reflects overnight quota saturation prior to UTC rollover & `0b69575` reboot |
| **Live Production 200-Ball DB Window (`2a07c54`)** | Supabase `balls` (`seq 27673..27873`) | **`34.5%` (`69/200`)** | **`46.4%` (`58/125`)** | — | Prior 200-ball window (`gemma-26b: 29`, `flash-lite: 24`, `groq: 12`, `openrouter: 4`, `fallback: 131`) |
