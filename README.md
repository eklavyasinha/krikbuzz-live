# Krikbuzz Live

Real-time T20 cricket match centre with sub-second WebSocket fan-out, reconnect missed-ball replay, per-over predictions & leaderboard, moderated fan chat, and grounded AI commentary & Q&A.

- **Live Deployment:** `https://krikbuzz-live-0dki.onrender.com` (Render Free Docker web service + Supabase Free PostgreSQL + UptimeRobot 5-minute `/api/health` pinger)

---

## Tech Stack (Zero-Budget Architecture)

- **Backend & Realtime:** Node.js 22+ · Express · TypeScript · `ws` WebSocket hub
- **Simulator:** In-process drift-corrected 3-second T20 delivery engine with PostgreSQL lease lock, monotonic sequence continuity, and persisted state recovery
- **Database:** PostgreSQL (`pg` parameterized queries + numbered SQL migrations `001_init.sql`, `002_core_features.sql`, `003_commentary_provider.sql`, and `004_ai_quota_budget.sql`) hosted on **Supabase Free** (local test fallback uses `@electric-sql/pglite` only when `DATABASE_URL` is absent in dev/test)
- **Frontend:** Next.js 15 (React + TypeScript, `output: 'export'` with self-hosted `.woff2` fonts via `next/font/local` served from Express in production, `#0A0A0B`/`#111113` hairline dark broadcast UI, centered `60–108px` condensed scoreboard, thin `MAR` teal `#36B6A0` / `BLZ` gold `#E8B84E` team identity accents, Win Probability estimate bar, Last-10-Overs Momentum strip, Manhattan & Run-Rate Worm charts, Over Challenge tiles, podium Leaderboard, sticky mini-scorebar, mobile 5-tab bottom bar, P4 **PWA Offline Scorecard** snapshot + service worker, and **Voice Ask** microphone input)
- **AI:** Quota-budgeted 3-pool commentary failover (`gemini` Gemma 4 -> `groq` high-impact failover -> `gemini-flash` `v1beta` high-impact overflow -> deterministic template) tracked persistently in `ai_daily_usage`, while reserving `gemini-3.1-flash-lite` exclusively for Chat Moderation, Ask the Match, and G2 Innings Summaries. Every ball stores honest `commentary_source`, `commentary_provider`, and `commentary_model`.
- **Hosting:** Portable offline-font Docker single-service deployment on **Render Free** + external `/api/health` monitor ([UPTIME_SETUP.md](docs/UPTIME_SETUP.md))

---

## Implemented API & WebSocket Endpoints

| Endpoint | Contract | Auth / Role |
|---|---|---|
| `GET /api/health` | `200 { "status": "ok", ... }` | Public |
| `GET /api/health/ready` *(extension)* | `200` if DB healthy, `503` if DB unreachable | Public |
| `POST /api/auth/signup` | `201 { token, user }` (always `fan`) | Public (IP rate-limited) |
| `POST /api/auth/login` | `200 { token, user }` / `401` generic error | Public (IP rate-limited) |
| `GET /api/auth/me` *(extension)* | `200 { user }` | Bearer JWT |
| `GET /api/matches` | `200 { matches }` (`demo` always live) | Public |
| `GET /api/matches/:id/balls?since=<seq>` | `200 { balls, lastSeq, hasMore }` (cap 500) | Public |
| `GET /api/matches/:id/scorecard` *(extension)* | `200 { match, scorecard, openWindow, inningsSummaries }` | Public |
| `POST /api/matches/:id/simulate` | `{ action?: 'step'\|'start'\|'pause'\|'resume' }` | Admin Bearer JWT |
| `POST /api/matches/:id/predictions` | `201 { prediction }` (next over before first ball) | Bearer JWT |
| `GET /api/matches/:id/predictions/me` *(extension)* | `200 { predictions }` (active cycle) | Bearer JWT |
| `GET /api/matches/:id/leaderboard` | `200 { leaderboard }` (active cycle, top 100) | Public |
| `POST /api/matches/:id/chat` | `201 { message }` / `422` abusive / `429` (>5/10s) | Bearer JWT |
| `GET /api/matches/:id/chat?limit=&before=` *(extension)* | `200 { messages }` | Public |
| `POST /api/matches/:id/ask` | `200 { answer }` (grounded or honest refusal; 10/min) | Bearer JWT |
| `WS /ws?matchId=<id>&since=<seq>` | Live `ball`, `commentary`, `chat`, `prediction_result`, `leaderboard`, `innings_summary` (G2), `system` events + replay catch-up | Public |

---

## Local Development

```bash
cp .env.example .env
npm install
npm --prefix web install
npm run typecheck
npm run build:all
npm test
npm run dev
```

When `DATABASE_URL` is unset in `development` or `test`, the server runs on a clearly logged local `@electric-sql/pglite` PostgreSQL fallback. Production (`NODE_ENV=production`) strictly requires `DATABASE_URL` and `JWT_SECRET`. Docker builds require zero external font downloads thanks to self-hosted `.woff2` assets under `web/src/app/fonts/`.

---

## Evaluator Test Logins

- **Self-service Fan account (live right now):** Create any fan account immediately at [`https://krikbuzz-live-0dki.onrender.com/signup`](https://krikbuzz-live-0dki.onrender.com/signup) (or `POST /api/auth/signup`) to test Over Challenge predictions, Leaderboard scoring, Moderated Chat (`422` abusive block & `201` publish), Ask the Match, and Voice Ask.
- **Seeded evaluation accounts (`admin` & `demo fan`):** Both `admin@krikbuzz.demo` (role `admin`, required for `POST /api/matches/demo/simulate`) and `fan@krikbuzz.demo` (role `fan`) are seeded in Supabase PostgreSQL from Render environment secrets (`ADMIN_EMAIL` / `ADMIN_PASSWORD`, `DEMO_FAN_EMAIL` / `DEMO_FAN_PASSWORD`). Per repository security hygiene, production Render passwords are never committed to public Git or this `README.md`; working seeded credentials are supplied privately in the competition submission form (and can be updated in Render Dashboard at any time by setting `RESET_SEED_PASSWORDS=true` for one deploy).

---

## Free-Tier AI Quota Audit & Longevity Strategy

At **1 delivery every 3 seconds continuously (`28,800` balls/day)**, free-tier APIs cannot cover 100% of routine deliveries 24/7 once Groq daily caps (`100` RPD/model) or Gemini upstream `503`/`504` demand spikes intervene. Instead of burning all free daily quota in ~20 minutes overnight, PR #6 introduces persistent UTC-day quota budgeting (`QuotaBudgetTracker` + PostgreSQL `ai_daily_usage`), cumulative hourly pacing, and **Key-Moment impact tiering**:

| Pool | Provider & Models | Measured Free-Tier Limits | Budgeted Cap & Allowed Scope | Role |
|---|---|---|---|---|
| **Pool 1 (Primary)** | Gemini: `gemma-4-26b-a4b-it`, `gemma-4-31b-it` | `30 RPM / 16K TPM / 14,400 RPD` each (intermittent `503`/`504` at peak load) | `14,000/day`, unpaced, **all balls** (`26b` prioritized) | Primary live commentary |
| **Pool 2 (Failover)** | Groq: `qwen/qwen3.8-27b`, `allam-2-7b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b` | `100 RPD / 8,000 TPM` each (`400 RPD` combined; zero HTTP header headroom past `100`) | `90/day/model` (`utc_day_cumulative`), **High-Impact Key Moments only** | Instant failover on Gemma errors |
| **Pool 3 (Overflow)** | Gemini `v1beta`: `gemini-3.5-flash-lite`, `gemini-flash-lite-latest`, `gemini-3-flash-preview` | Audited active `200 OK` (~`790–1,430 ms` on `generateContent` `MINIMAL` thinking) | `60/day/model` (`<= 6/hr/model`, `180/day` combined), **High-Impact Key Moments only** | Steady hourly backup for key moments |
| **Protected Reserve** | Gemini: `gemini-3.1-flash-lite` | `15 RPM / 250K TPM / 500 RPD` | **100% excluded from commentary queue** | Chat Moderation, Ask & G2 Recap only |

- **High-Impact Key Moments (`classifyBallPriority`):** Wickets, `4`s, `6`s, over-end balls (`.6`), innings openers (`1.1`), and 2nd-innings death overs (`19`–`20`). Routine balls fall back cleanly to deterministic templates whenever Pool 1 (`Gemma`) is cooling down, never mislabeling templates as AI.
- **Measured Results:**
  - Controlled 200-ball dual-provider benchmark (`docs/ai-gate-report-groq-200.json`): **`199/200` AI (`99.5%`)**, `439 ms` avg latency.
  - Pre-budgeting exhaustion live baseline (`#20521..#20621`): `24/90` settled AI (`26.7%`).
  - Post-fix (`PR #6`, `6a0c3af`) live production window `1` (`#20939..#21026`, `88` settled): **`26/88` AI (`29.5%` overall)** and **`21/30` Key Moments AI (`70.0%`)**, evenly spread across `gemini-3.5-flash-lite` (`6`), `gemini-flash-lite-latest` (`6`), `gemini-3-flash-preview` (`6`), `gemma-4-26b-a4b-it` (`7`), and `openai/gpt-oss-20b` (`1`).
  - Subsequent live steady-state window (`#21293..#21389`, `97` settled, while pre-exhausted Groq awaited UTC reset and hourly Flash cap preserved future hours): **`23/97` AI (`23.7%`)** purely from `gemma-4-26b-a4b-it`, with `gemini-3.1-flash-lite` intact.

## Gate & Benchmark Scripts

```bash
npm run db:init                                      # Run SQL migrations & EXPLAIN check
npm run gate:ws50 -- --http http://localhost:4000    # 50-client WS fan-out latency benchmark
npm run gate:soak -- --http http://localhost:4000    # 2-hour continuous soak & reconnect check
npm run gate:ai                                      # 600-ball AI commentary quota benchmark
npm run gate:live -- --http http://localhost:4000    # Live health + reconnect replay check
```

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — System design, database schema, WebSocket replay protocol, AI quota & failure policies, scaling analysis
- [TEST_RESULTS.md](TEST_RESULTS.md) — Honest measured live & local test and gate results
- [docs/REQUIREMENT_CHECKLIST.md](docs/REQUIREMENT_CHECKLIST.md) — Live requirement-to-file-to-test matrix
- [docs/DECISION_LOG.md](docs/DECISION_LOG.md) — Engineering decisions & trade-offs
- [docs/AI_USAGE_LOG.md](docs/AI_USAGE_LOG.md) — Honest AI usage & verification log
- [docs/UPTIME_SETUP.md](docs/UPTIME_SETUP.md) — External monitor & sleep-mitigation notes
