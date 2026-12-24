# Krikbuzz Live

Real-time T20 cricket match centre with sub-second WebSocket fan-out, reconnect missed-ball replay, per-over predictions & leaderboard, moderated fan chat, and grounded AI commentary & Q&A.

> **Current Build Stage:** Phase 1 Feasibility Gate Skeleton completed locally; progressing into Phase 2+ mandatory features. See [TEST_RESULTS.md](TEST_RESULTS.md) for exact PASS / BLOCKED / NOT RUN status.

---

## Tech Stack (Locked Zero-Budget Architecture)

- **Backend & Realtime:** Node.js 22+ · Express · TypeScript · `ws` WebSocket hub
- **Simulator:** In-process drift-corrected 3-second T20 delivery engine with PostgreSQL lease lock and persisted state recovery
- **Database:** PostgreSQL (`pg` parameterized queries + numbered SQL migrations) hosted on **Supabase Free** (local test fallback uses `@electric-sql/pglite` only when `DATABASE_URL` is absent in dev/test)
- **Frontend:** Next.js + React + TypeScript *(Phase 8)*
- **AI:** `@google/genai` (Gemini API prioritizing `gemma-4-31b-it` / `gemma-4-26b-a4b-it` for commentary and `gemini-3.5-flash-lite` for moderation & Q&A), with quota-aware queue and honest templated fallback
- **Hosting:** Portable Docker single-service deployment targeting **Render Free** + external `/api/health` monitor ([UPTIME_SETUP.md](docs/UPTIME_SETUP.md))

---

## Implemented Endpoints (Current Phase 1 Skeleton)

| Endpoint | Contract | Status |
|---|---|---|
| `GET /api/health` | `200 { "status": "ok", ... }` | Implemented |
| `GET /api/health/ready` *(extension)* | `200` if DB healthy, `503` if DB unreachable | Implemented |
| `GET /api/matches` | `200 { "matches": [...] }` (`demo` always live) | Implemented |
| `GET /api/matches/:id/balls?since=<seq>` | `200 { "balls": [...], "lastSeq", "hasMore" }` (cap 500) | Implemented |
| `WS /ws?matchId=<id>&since=<seq>` | Live ball fan-out + replay/live race-free catch-up | Implemented |

Auth, predictions, chat, Ask the match, admin simulate, and Next.js UI are scheduled in Phases 2–8 (see [REQUIREMENT_CHECKLIST.md](docs/REQUIREMENT_CHECKLIST.md)).

---

## Local Development

```bash
cp .env.example .env
npm install
npm run typecheck
npm test
npm run dev
```

When `DATABASE_URL` is unset in `development` or `test`, the server runs on a clearly logged local `@electric-sql/pglite` PostgreSQL fallback. Production (`NODE_ENV=production`) strictly requires `DATABASE_URL`.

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
- [TEST_RESULTS.md](TEST_RESULTS.md) — Honest measured test & gate results
- [docs/REQUIREMENT_CHECKLIST.md](docs/REQUIREMENT_CHECKLIST.md) — Live requirement-to-file-to-test matrix
- [docs/DECISION_LOG.md](docs/DECISION_LOG.md) — Engineering decisions & trade-offs
- [docs/AI_USAGE_LOG.md](docs/AI_USAGE_LOG.md) — Honest AI usage & verification log
- [docs/UPTIME_SETUP.md](docs/UPTIME_SETUP.md) — External monitor & sleep-mitigation notes
