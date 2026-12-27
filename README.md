# Krikbuzz Live

**Real-time AI-powered cricket match center** combining an always-live 3-second T20 simulator, WebSocket sequence-replay with zero-gap recovery, an OmniRoute parallel multi-provider AI commentary engine, over-by-over predictions with live leaderboard scoring, moderated fan chat, and database-grounded match Q&A.

> **Live Production App:** [https://krikbuzz-live-0dki.onrender.com](https://krikbuzz-live-0dki.onrender.com)  
> **Health Endpoint:** [https://krikbuzz-live-0dki.onrender.com/api/health](https://krikbuzz-live-0dki.onrender.com/api/health)  
> **Repository:** [https://github.com/eklavyasinha/krikbuzz-live](https://github.com/eklavyasinha/krikbuzz-live)

### Seeded Demo Accounts (Verified Live)

| Role | Email | Password | Permissions |
|---|---|---|---|
| **Admin** | `admin@krikbuzz.demo` | `KrikbuzzAdmin!26` | Simulator controls (`start` / `pause` / `resume` / `step`) + all fan features |
| **Fan** | `fan@krikbuzz.demo` | `KrikbuzzFan!26` | Over predictions, leaderboard, fan chat, Ask the Match (`POST /simulate` returns `403`) |

---

## Final Production UI

### Desktop (`1440×900` — Light Editorial Broadcast Desk)

![Krikbuzz Live Desktop UI](docs/screenshots/live-desktop-1440x900.png)

### Mobile (`390×844` — Native App Layout, Sticky Scorebar, 5-Tab Bottom Dock)

<img src="docs/screenshots/live-mobile-390x844.png" alt="Krikbuzz Live Mobile UI at 390x844" width="390" />

---

## Implemented Features & Honest Status

### Mandatory (M1–M7) — **ALL PASS (Live Verified)**
- **M1 — Health, Postgres Schema & Auth (`200`/`201`/`401`/`403`):** `GET /api/health` (`< 50ms`, LLM-independent), 4 numbered PostgreSQL migrations (`users`, `matches`, `balls`, `predictions`, `chat_messages`, `simulator_lock`, `innings_summaries`, `ai_daily_usage`), `bcryptjs` password hashing, `HS256` JWT Bearer auth, idempotent seeding (`ADMIN_*` & `DEMO_FAN_*`), and IP rate limiting.
- **M2 — Always-Live T20 Match Engine & Single-Leader Simulator:** 3-second tick generating fictional squads **Mumbai Mariners (`MAR`)** vs **Bengaluru Blazers (`BLZ`)**, full cricket laws (dots/1s/2s/3s/4s/6s, wides/no-balls/byes/leg-byes, wickets, strike rotation, non-consecutive bowler rule, innings break & target chase, infinite cycle rollover with monotonic `seq`), Postgres lease lock (`simulator_lock`), REST history (`/api/matches`, `/api/matches/:id/balls?since=`), and admin-only `/api/matches/:id/simulate`.
- **M3 — WebSocket Fan-Out & Reconnect Replay (`WS /ws?matchId=demo&since=<seq>`):** Direct in-memory fan-out (`6–21ms` spread across 50 live clients on Render) paired with replay/live buffer race elimination, match isolation (`4404`), slow-consumer backpressure termination, 30s heartbeat ping/pong, client exponential backoff with jitter, and REST fallback gap fill.
- **M4 — Over Predictions & Leaderboard:** Next-over run-bucket picks (`0-5`, `6-10`, `11+`), server-side first-ball lock (`409` once over opens), unique constraint per user/cycle/innings/over (`409`), idempotent transactional scoring (`+10` exact / `+3` adjacent / `0` miss / `void` on unplayed overs), real-time `prediction_result` WS broadcast, state-aware Next-Over & Leaderboard copy, and live Top-100 / Top-20 podium leaderboard.
- **M5 — Moderated Fan Chat:** Authenticated chat (`1–500` chars), `5 msgs / 10s` per-user rate limiting (`429` + `Retry-After`), pre-accept LLM moderation (`gemini-3.1-flash-lite`) returning `422` (`[FILTERED]`) for abuse without saving to DB or broadcasting, local safety pre-filter + 2.5s timeout fallback, and persisted cursor pagination surviving refreshes.
- **M6 — Non-Blocking AI Commentary & Database-Grounded Ask the Match:**
  - Async per-ball commentary queue keyed by `seq` (never delays live ball scoring/WS), strict factual & complete-sentence validator (rejects wrong scores, swapped batters/bowlers, unbacked dismissals, premature innings-end phrasing, mid-over `"keeps the strike"` slips on singles, ellipses/dangling clauses, and short fragments <20 chars / <4 words), role-aware OmniRoute quota failover (`corace` 10-minute slice pacing beside healthy primary vs `failover` accrued UTC burst headroom whenever primary hits upstream 503s, capped `90s` circuit backoff, and validation-error isolation from circuit breaker), honest `commentary_source` (`'ai'` | `'fallback'`), `commentary_provider`, and `commentary_model` persisted in Postgres/API/docs while keeping fan-facing UI clean (subtle `"AI"` tag only on AI-generated rows), plus startup/10-second orphan cleanup settling stale nulls after 9s (paired with a 6s client shimmer ceiling).
  - `POST /api/matches/:id/ask` computes deterministic SQL/scorecard facts first, validates every number and squad player attribution strictly against Postgres state, refuses unanswerable/out-of-scope questions with HTTP `200`, presents clickable sign-in prompt chips to guests, and isolates `gemini-3.1-flash-lite` quota so chat/Q&A keep working even when high-volume commentary saturates free tiers.
- **M7 — Light Editorial Broadcast UI & Self-Hosted Webfonts:** Warm ivory canvas (`#F6F4EF`) + `#101828` dark broadcast hero block with dynamic IST match-centre metadata (`Arabian Sea Oval (Demo)`, toss, live IST date), custom geometric SVG `MAR` (`#0E9594`) & `BLZ` (`#D9930D`) club crests, subdued header `Sign Up` button so the Score Hero dominates, coral `LIVE` indicator (`#FF5C39`), immediate WS `Live` hydration right after scorecard load, self-hosted `.woff2` `Barlow Condensed` + `Inter` + `JetBrains Mono` (`next/font/local`, zero build-time network dependency), expected-wicket resource-calibrated `Win Probability (Est.)` bar, deterministic `c <fielder> b <bowler>` / `c & b` dismissals, over-break `Last Over · Bowler` display with active `* in progress` chart markers, compact empty Chat/Leaderboard states, strict tab isolation (`Ball-by-Ball` vs `Scorecard & Charts` vs `Ask`), atomic `seq`-synchronized client reduction (`liveScorecard.ts` + `useMatchSocket.ts`), and `prefers-reduced-motion` support.

### Good-to-Have & Bonus Features
- **G2 — AI Innings Summary (`PASS` Live Verified):** Automatically generates **3 strictly grounded highlights** (top scorer, best bowler, turning-point over) at innings completion (`innings_summaries`, `innings_summary` WS event, persistent recap card under Scorecard & Charts) with sentence-completeness and bowling-figure verification so recaps never truncate mid-sentence.
- **Bonus — PWA Offline Scorecard (`PASS` Verified Live on PR #6 / Unchanged):** Installable `manifest.webmanifest`, `/sw.js` with network-only `/api/*` & `/ws*` bypass (`Cache-Control: no-cache`), and `localStorage` offline snapshot recovery banner (`Offline cached scorecard`).
- **Bonus — Voice Ask (`PARTIAL` — Code Verified):** Optional Web Speech API microphone toggle in `AskPanel` with graceful feature-detection fallback (physical microphone permission unverified in headless browsers).
- **G1 — Multi-Instance Redis Pub/Sub (`DEFERRED` / Intentional Cut):** Kept intentionally off (`REDIS_URL` unset) for single-instance Render Free stability rather than adding an unprovisioned dependency.

---

## Architecture Overview & Tech Stack

- **Backend:** Node.js `22`, Express `4`, TypeScript `7`, `ws` WebSocket server, `pg` parameterized PostgreSQL driver
- **Database:** Supabase Free PostgreSQL (4 SQL migrations in [server/db/migrations/](server/db/migrations/), plus local `@electric-sql/pglite` non-production test fallback)
- **Frontend:** Next.js `15.5` static export (`output: 'export'` served directly by Express in production, zero split-origin WS issues), self-hosted `.woff2` fonts
- **AI Router & Providers (`server/src/services/ai/`):** `@google/genai` (`3.12.0` via Google AI Studio), Groq OpenAI-compatible API, OpenRouter `:free` OpenAI-compatible API
- **Container & Hosting:** Multi-stage `node:22-alpine` [Dockerfile](Dockerfile) deployed on Render Free (`render.yaml`) with UptimeRobot 5-minute external `/api/health` monitoring (note: Render Free does not guarantee 24/7 SLA).

Deep architecture, SQL schema, WebSocket replay race protocol, OmniRoute router state machine, and 100k-fan scaling design are documented in [ARCHITECTURE.md](ARCHITECTURE.md).

---

## Actual Measured Results & Benchmarks

Full logs and commands live in [TEST_RESULTS.md](TEST_RESULTS.md). Summary of latest observed measurements on production commit `0e9470a` and preceding gates:

| Verification Check | Target | Status | Measured Result |
|---|---|---|---|
| TypeScript & Next.js Static Build | Local (`0e9470a`) | **PASS** | `tsc` server + `web` clean; `/` `23.1 kB` (First Load JS `129 kB`) |
| Unit & Integration Suite (`npm test`) | Local PGlite (`aef05b5`) | **PASS** | **`12/12` files, `52/52` tests passed** in `5.47s` (adds PST reset `108/108` unlock, Groq rolling `20m` cooldown, `20:00–22:00 IST` + walkthrough reserves, and unpaced Gemma duty-cycle coverage) |
| Clean Container Build (`docker build --no-cache`) | Local (`0e9470a`) | **PASS** | `20/20` stages built in **`52.8s`**, zero font network calls |
| Production Dependency Audit (`npm audit --omit=dev`) | Local (`0e9470a`) | **PASS** | **`0` vulnerabilities** |
| Live WebSocket Reconnect Replay (`gate:live`) | `0dki` (`0e9470a`) | **PASS** | Exact continuous sequence replay across reconnect (`58439, 58440 -> 58441..58443`) |
| 50-Client WS Load Fan-Out (`gate:ws50`) | `0dki` (`0e9470a`) | **PASS** | `50/50` clients, `0` dupes, `0` gaps, **`5–6 ms`** (`p50: 5 ms`) fan-out spread (`466–554 ms` total E2E) |
| 2-Hour Continuous Live Soak (`docs/soak-report.json`) | `0dki` (`ee03bf1`) | **PASS** | `7,206,594 ms`, **`2,341` balls**, `0` dupes/gaps, `7` reconnect recoveries, `691/691` `/api/health` OK |
| Desktop (`1440×900`) & Mobile (`390×844`) Live E2E | `0dki` (`0e9470a`) | **PASS** | `0` console errors, `0px` horizontal overflow settled; calibrated Win Prob (`MAR 71% / 29% BLZ` at `112/4`), `c <fielder> b <bowler>` dismissals, dynamic `26 Dec 2026` date, immediate `Live` status, `Last Over · Bowler` on over break, `* in progress` charts, interactive guest Ask chips, compact empty panels, `0` stuck shimmers |
| Dual-Provider AI Benchmark (`docs/ai-gate-report-groq-200.json`) | 200-ball suite | **PASS** | **`199/200` AI (`99.5%`)**, `439 ms` avg AI latency (`groq: 175`, `gemini: 24`) |
| Baseline 600-Ball Gemma Benchmark (`docs/ai-gate-report.json`) | 30-min / 600 balls | **PASS** | `234/600` AI (`39.0%`) / `366/600` fallback (`61.0%`), `2,198 ms` avg AI latency |
| **Live 200-Ball Window — IST Evening (`8ddedf8`)** | `0dki` (`seq 54187..54386`) | **PASS** | **`87/200` AI (`43.5%`)**, **`76/79` Key Moments (`96.2%`)**, **`1,451 ms`** avg winner latency while `gemma-4-26b-a4b-it` had 503 spikes (`flash-lite: 35`, `gpt-oss-120b: 16`, `gpt-oss-20b: 14`, `gemma-26b: 12`, `allam-2-7b: 8`, `openrouter: 2`, `fallback: 113`) |
| **Live 200-Ball Window — 27 Dec Pre-Fix (`14:36 IST`)** | `0dki` (`4447e72`) | **FAIL (Quota Lock)** | `6/200` AI (`3.0%`), `4/82` Key Moments (`4.9%`) — pre-`08:00 UTC` PST lock kept `gemini-3.5-flash-lite` shrunk to `108/108`, locked Groq for `8.2–12.9h`, and `10s–90s` Gemma cooldowns benched `96.7%` of attempts |
| **Live 17-Min Window — 27 Dec Post-Fix (`aef05b5`, `15:42 IST`)** | `0dki` (`seq 76810..77166`, `uptime 1033s`) | **PASS (Restored)** | **`60/200` AI (`30.0%`)**, **`28/81` Key Moments (`34.6%`)** steady state (`91/311 = 29.3%` overall / `45/134 = 33.6%` Key Moments across 16m; `1,381 ms` avg latency), while saving **`361/400` Flash-Lite**, **`6/16` Flash-Preview**, **`19/40` OpenRouter (`36/50` real)** & **Groq (`63/42/40/40`)** for `20:00–22:00 IST` + walkthrough |

### Honest AI Free-Tier Quota Strategy
At 3-second delivery ticks (`~28,800 balls/day`), **no single free LLM key covers 100% of balls continuously over 24 hours**:
- **Commentary Chain (4 Pools, Submission-Window Paced + Solo-Free-First Cascade):**
  1. **Pool 1 — Gemini Gemma (`gemma-4-26b-a4b-it`):** Unpaced bulk (`~14,000/day` budget; `31b` excluded). Runs first on all deliveries (`[0]` transient degraded step, `8`-failure threshold, `[3s, 6s]` max cooldown) so free `~29–33%` `200 OK` wins during Google `503` load never spend scarce quota.
  2. **Pool 2 — Gemini Flash Overflow (`gemini-3.5-flash-lite` `400/day` on `pst_ist_weighted`, `gemini-3-flash-preview` `16/day`):** Key Moments only (wickets, boundaries, 50-run milestones, over-ends, openers, death overs). Tracks Google's `08:00 UTC` (`1:30 PM IST`) Pacific reset cleanly (`pst-YYYY-MM-DD`), holds `72%` of `Flash-Lite` (`~288`) & `100%` of remaining `Flash-Preview` (`6/6`) until `20:00–22:00 IST` + walkthrough.
  3. **Pool 3 — Groq Pool (`80/day` config per model; `100` rolling 24h upstream):** Key Moments only (`hourlyCap: 5`), recovering in ~`20 min` on rolling `429`s without `14h` UTC-midnight lockouts or cap shrinking.
  4. **Pool 4 — OpenRouter `:free` Reserve (`40/day` shared guard inside `50` free RPD):** Key Moments only, keeping `45%` untouched until `20:00 IST` (`15%` reserved for `22:00+` walkthrough) with zero parallel-loser waste.
  5. **Deterministic Cricket Fallback Template:** Always persists `commentary_source: 'fallback'` in Postgres/API responses whenever AI pools rate-limit, hit upstream `503`s, timeout, fail factual validation, or conserve reserve budget (rendered cleanly without noisy fallback badges).
- **Hard Reserve Isolation:** `gemini-3.1-flash-lite` (`500 RPD` free tier) is strictly reserved exclusively for **Moderation**, **Ask the Match**, and **Innings Summary (G2)** so fan-facing interactive AI never starves.
- **Realistic Submission-Window Expectation (`20:00–22:00 IST`, ~`900` Key Moments):** At `gemma-4-26b-a4b-it`'s observed `~29–33%` upstream success rate under Google `503` spikes, budgeted scarce pools (`~200` Flash-Lite + `~30` Groq + `~12` OpenRouter + `4` Flash-Preview) plus free Gemma combine for **`~50–55%` Key-Moment AI coverage** during 8–10 PM IST (higher if Google `503` demand eases) while keeping walkthrough reserves past 10 PM IST.

---

## Run Locally

```bash
# 1. Install backend + frontend dependencies
npm install
npm --prefix web install

# 2. Configure environment variables (.env is gitignored)
cp .env.example .env
# Fill DATABASE_URL, JWT_SECRET (>=32 chars), ADMIN_PASSWORD, DEMO_FAN_PASSWORD, and GEMINI_API_KEY

# 3. Apply Supabase / Postgres SQL migrations (001 through 004)
npm run db:init

# 4. Run full test suite (runs against isolated local PGlite without touching live DB)
npm test

# 5. Build and start full-stack server (API + WS + Simulator + static Next.js frontend)
npm run build:all
npm start
# App serves on http://localhost:4000
```

---

## Environment Variables Reference (Names Only)

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | Optional | HTTP/WS port (`4000` default; Render sets dynamically) |
| `NODE_ENV` | Required in prod | `development` \| `production` \| `test` (forbids PGlite fallback in `production`) |
| `TRUST_PROXY_HOPS` | Recommended prod | Reverse-proxy hop count for rate limiting (`1` on Render) |
| `CORS_ORIGIN` | Recommended prod | Allowed browser origin (`https://krikbuzz-live-0dki.onrender.com`) |
| `APP_BASE_URL` | Optional | Canonical public server URL |
| `DATABASE_URL` | Required in prod | Supabase Free PostgreSQL connection URI |
| `JWT_SECRET` | Required in prod | 32+ character `HS256` signing secret |
| `JWT_EXPIRES_IN` | Optional | JWT lifetime (default `7d`) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Startup seed | Initial seeded admin credentials (`RESET_SEED_PASSWORDS=true` to overwrite on boot) |
| `DEMO_FAN_EMAIL`, `DEMO_FAN_PASSWORD`, `DEMO_FAN_NAME` | Startup seed | Initial seeded fan credentials |
| `AI_COMMENTARY_PROVIDER`, `AI_COMMENTARY_MODELS` | Optional | Primary commentary pool config |
| `AI_COMMENTARY_RPM`, `AI_COMMENTARY_CONCURRENCY`, `AI_COMMENTARY_TIMEOUT_MS` | Optional | Primary commentary rate/concurrency/timeout guards |
| `AI_FLASH_COMMENTARY_MODELS`, `AI_FLASH_LITE_DAILY`, `AI_FLASH_PREVIEW_DAILY` | Optional | Key-moment Gemini Flash overflow pool config |
| `AI_GROQ_MODELS`, `AI_GROQ_RPM`, `AI_GROQ_TIMEOUT_MS`, `AI_GROQ_COMMENTARY_DAILY_PER_MODEL` | Optional | Key-moment Groq pool config |
| `AI_OPENROUTER_MODELS`, `AI_OPENROUTER_RPM`, `AI_OPENROUTER_TIMEOUT_MS`, `AI_OPENROUTER_DAILY_LIMIT` | Optional | Key-moment OpenRouter `:free` shared daily budget |
| `AI_MODERATION_PROVIDER`, `AI_MODERATION_MODEL` | Optional | Reserved moderation model (`gemini-3.1-flash-lite`) |
| `AI_ASK_PROVIDER`, `AI_ASK_MODEL` | Optional | Reserved Ask/G2 model (`gemini-3.1-flash-lite`) |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY` | Runtime keys | Provider API keys (omit any optional key for graceful pool skip) |
| `REDIS_URL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional P4 | Reserved for optional multi-instance Redis / Push |

---

## Documentation Index

- [ARCHITECTURE.md](ARCHITECTURE.md) — Schema, monotonic WebSocket replay protocol, Win Probability estimate, OmniRoute parallel router, and 100k-fan scaling blueprint
- [TEST_RESULTS.md](TEST_RESULTS.md) — Latest measured verification runs, live benchmarks, and gate transcripts
- [docs/REQUIREMENT_CHECKLIST.md](docs/REQUIREMENT_CHECKLIST.md) — Competition requirement → implementation → test mapping
- [docs/DECISION_LOG.md](docs/DECISION_LOG.md) — Chronological engineering tradeoffs and design decisions
- [docs/AI_USAGE_LOG.md](docs/AI_USAGE_LOG.md) — Transparent AI tooling, bugs caught, and review log
- [docs/AUDIT_AND_GATE.md](docs/AUDIT_AND_GATE.md) — Phase 0 feasibility audit and gate record
- [docs/UPTIME_SETUP.md](docs/UPTIME_SETUP.md) — External health-check ping configuration and sleep notes
