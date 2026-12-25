# Krikbuzz Live — Verification & Gate Test Results

All statuses reflect direct measured execution (`PASS` | `FAIL` | `PARTIAL` | `DEFERRED`). No unexecuted or extrapolated numbers are claimed.

---

## 1. Local & Container Verification (Commit `2a07c54`)

| Check | Command | Outcome | Measured Result |
|---|---|---|---|
| Server & Web Typecheck | `npm run typecheck && npm --prefix web exec tsc -- --noEmit` | **PASS** | `0` errors across backend and `web/` |
| Production Static + Server Build | `npm run build && npm run build:web` | **PASS** | Next.js `15.5.31` static export (`/` `18.4 kB`, First Load JS `125 kB`, `/login` `109 kB`, `/signup` `109 kB`) |
| Full Unit & Integration Suite | `npm test` (`vitest run`) | **PASS** | **`12/12` test files, `45/45` tests passed** in `5.32s` (`PGlite` PostgreSQL engine + mock providers) |
| Clean Container Build | `docker build --no-cache -t krikbuzz-live:final .` | **PASS** | `20/20` Docker build steps completed in **`53.3s`**, self-hosted `.woff2` fonts built network-free |
| Production Dependency Audit | `npm audit --omit=dev` | **PASS** | **`0` vulnerabilities** |

---

## 2. Live Production Gate & E2E Verification (`https://krikbuzz-live-0dki.onrender.com`, Commit `2a07c54`)

- **Health & Boot Reconciliation (`/api/health`):** **PASS** — `{ "status": "ok", "db": "ok", "simulatorStatus": "running" }` verified live (`lastSeq: 27857..27873+`); startup `reconcileStaleNullCommentary` cleared all `13` historical mid-deploy `commentary IS NULL` rows (`0` stale nulls remaining >20s old).
- **Seeded Accounts & RBAC Contract:** **PASS**
  - `POST /api/auth/login` (`admin@krikbuzz.demo` / `KrikbuzzAdmin!26`) -> `200 OK` (`role: "admin"`)
  - `POST /api/auth/login` (`fan@krikbuzz.demo` / `KrikbuzzFan!26`) -> `200 OK` (`role: "fan"`)
  - `POST /api/matches/demo/simulate` (`{"action":"resume"}`) -> `401` anonymous / `403` fan / `200` admin
- **Live Reconnect Replay Gate (`npm run gate:live -- --http https://krikbuzz-live-0dki.onrender.com`):** **PASS**
  - Disconnected after `27863, 27864` -> reconnected with `?since=27864` -> received exact contiguous deliveries `[27865, 27866, 27867]` with zero gaps or duplicates.
- **50-Client Live WebSocket Load Gate (`npm run gate:ws50 -- --http https://krikbuzz-live-0dki.onrender.com`):** **PASS**
  - `50/50` concurrent WebSocket clients connected (`wss://krikbuzz-live-0dki.onrender.com`), `3` complete broadcast sequences delivered, **`0` duplicates, `0` out-of-order deliveries**, fan-out spread `min: 15ms`, `p50: 32ms`, `p95: 96ms`, **`max: 96ms`** (`createdToReceiveMs`: `min: 383ms`, `p50: 407ms`, `p95: 625ms`, `max: 628ms`).
- **Live Browser E2E — Desktop (`1440×900`):** **PASS**
  - Zero console errors, zero uncaught page errors, `0px` horizontal overflow (`html/body` width within viewport; header CTA right edge `1264px <= 1440px`).
  - Verified Light Editorial broadcast hero, `Bowling Attack` displaying live bowler & figures, inviting empty Leaderboard card prior to picks, `Scorecard & Charts` (`Batter`/`Bowler` tables + Momentum/Manhattan/Worm charts), `Demo Fan` login/signout, Over Challenge prediction (`201 OK`, `LOCKED ✓`, clean `locked` status), moderated chat (`422 [FILTERED] personal insult` blocked + `201 OK` clean message), and grounded `Ask the Match` (`200 OK` citing live score without internal `Cycle` prefix).
- **Live Browser E2E — Mobile Incognito (`390×844`):** **PASS**
  - Zero console errors, `0px` horizontal overflow (`body/main` width `390px` across Home, Scorecard, Predict, Chat, Ask, and `/signup`).
  - Verified all `Recent 12 Balls` chips fit inside the `364px` card even with wide extras (`1wd`, `77.8–85.0px` right clearance), flush sticky mini-scorebar (`0px` gap below `54px` header, single-line `BLZ 12/1 (1.1)`), and full visibility of all 6 Scorecard Batting columns (`Batter`, `R`, `B`, `4s`, `6s`, `SR`).

---

## 3. Earlier Continuous Stability & Offline Gates

- **2-Hour Live Soak Test (`docs/soak-report.json`, against `https://krikbuzz-live-0dki.onrender.com`):** **PASS**
  - Duration: `7,206,594 ms` (`2h 0m 7s`)
  - Total deliveries received: **`2,341`** (`finalSeq: 2935`)
  - `duplicateSeqs`: **`0`**, `missingSeqGaps`: **`0`**
  - Auto-reconnect cycles survived across live mid-run Render redeploys: **`7`**
  - `/api/health` checks during soak: **`691/691` (`0` failures)**
- **PWA Offline Scorecard Verification (`PR #6` / `6a0c3af` — Unchanged in `2a07c54`):** **PASS**
  - Verified in headless Chrome over HTTPS on `https://krikbuzz-live-0dki.onrender.com`: `swReady: true`, offline page reload rendered cached `localStorage` scorecard (`127/4`) + explicit offline banner while `/api/*` and `/ws*` stayed network-only.
- **CodeRabbit PR Reviews:** **PARTIAL**
  - PR #1 (`19` findings) and PR #3 (`9` findings) reviewed via CodeRabbit MCP and resolved prior to merge.
  - PR #4, PR #5, PR #6 remote reviews skipped automatically by CodeRabbit (`repository has < 10 stars`); local CodeRabbit CLI is not installed on the build host.

---

## 4. AI Coverage Measurements (Benchmarks + Live Production `2a07c54`)

| Measurement Run | Dataset / Window | Overall AI % | Key-Moment AI % | Avg AI Latency | Breakdown / Notes |
|---|---|---|---|---|---|
| **Baseline Single-Provider Benchmark** (`docs/ai-gate-report.json`) | 600 balls / 30 min (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`) | `39.0%` (`234/600`) | — | `2,198 ms` | `26b`: `212/504`, `31b`: `22/390`; upstream `503`/`504` failures caused `61.0%` fallback |
| **Peak-Spike Single-Provider Benchmark** (`docs/ai-gate-report-200.json`) | 200 balls | `10.0%` (`20/200`) | — | `1,872 ms` | Proved single hosted provider was a bottleneck under peak `503` spikes |
| **Dual-Provider Benchmark** (`docs/ai-gate-report-groq-200.json`) | 200 balls (`Gemma` + `Groq`) | **`99.5%` (`199/200`)** | — | **`439 ms`** | `groq: 175`, `gemini: 24`, `fallback: 1` |
| **Live Production Boot Window (`2a07c54`)** | `/api/health` (`recentWindow` after `74s`) | **`68.4%` (`13/19`)** | **`81.3%` (`13/16`)** | `2,751 ms` (race winner) | `10` raced balls, `31` parallel calls across `gemini`, `gemini-flash`, `groq`, `openrouter`; `0/30` factual contradictions in Supabase post-`2a07c54` audit |
| **Live Production 200-Ball DB Window** | Supabase `balls` (`seq 27673..27873`) | **`34.5%` (`69/200`)** | **`46.4%` (`58/125`)** | — | Spans rolling redeploy + Groq hitting daily RPD caps cleanly: `gemma-26b` (`29`), `gemini-3.5-flash-lite` (`24`), `groq` (`12`), `openrouter` (`4`), deterministic `fallback` (`131`) |
