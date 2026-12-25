# Krikbuzz Live

Real-time T20 cricket match centre with sub-second WebSocket fan-out, reconnect missed-ball replay, per-over predictions & leaderboard, moderated fan chat, and grounded AI commentary & Q&A.

- **Live Deployment:** `https://krikbuzz-live-0dki.onrender.com` (Render Free Docker web service + Supabase Free PostgreSQL + UptimeRobot 5-minute `/api/health` pinger)

---

## Tech Stack (Zero-Budget Architecture)

- **Backend & Realtime:** Node.js 22+ · Express · TypeScript · `ws` WebSocket hub
- **Simulator:** In-process drift-corrected 3-second T20 delivery engine with PostgreSQL lease lock, monotonic sequence continuity, and persisted state recovery
- **Database:** PostgreSQL (`pg` parameterized queries + numbered SQL migrations `001_init.sql`, `002_core_features.sql`, and `003_commentary_provider.sql`) hosted on **Supabase Free** (local test fallback uses `@electric-sql/pglite` only when `DATABASE_URL` is absent in dev/test)
- **Frontend:** Next.js 15 (React + TypeScript, `output: 'export'` with self-hosted `.woff2` fonts via `next/font/local` served from Express in production, broadcast stadium-night hero with diagonal `MAR` teal `#36B6A0` / `BLZ` gold `#E8B84E` split, lower-third telemetry & Win Probability estimate bar, Last-10-Overs Momentum strip, Manhattan & Run-Rate Worm charts, Over Challenge tiles, podium Leaderboard, sticky mini-scorebar, mobile 5-tab bottom bar, P4 **PWA Offline Scorecard** snapshot + service worker, and **Voice Ask** microphone input)
- **AI:** Multi-provider commentary failover chain (`@google/genai` `^3.12.0` prioritizing `gemma-4-26b-a4b-it` / `gemma-4-31b-it` -> automatic failover to **Groq** `qwen/qwen3.8-27b` / `allam-2-7b` / `openai/gpt-oss-120b` / `openai/gpt-oss-20b` when `GROQ_API_KEY` is configured -> grounded deterministic template fallback) + `gemini-3.1-flash-lite` for chat moderation & Ask phrasing, with per-provider quota queues and honest `commentary_source` / `commentary_provider` / `commentary_model` tracking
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
