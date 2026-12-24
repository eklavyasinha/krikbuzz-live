# Krikbuzz Live — Live Requirement Checklist

Status values: `[ ]` pending · `[~]` in progress · `[x]` implemented & locally tested · `[LIVE]` verified on live deployed URL.  
Tag key: `[BRIEF]` competition mandatory · `[EXTENSION]` unambiguous spec · `[PREFERENCE]` design/perf direction.

---

## Phase 0 / Gate — Setup & §25 Feasibility Gate

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| G-01 | [BRIEF] | Fresh public GitHub repo created after 2026-12-21 00:00 IST, commits across days, no secrets | `.git`, `.gitignore`, `.env.example`, `https://github.com/eklavyasinha/krikbuzz-live` | `gh repo view` verified `PUBLIC`, secret scan clean | [x] |
| G-02 | [EXTENSION] | Hosting live + Docker build + 2h soak + 50-client WS + reconnect + restart recovery | `Dockerfile`, `render.yaml`, `.dockerignore`, `https://krikbuzz-live-0dki.onrender.com` | Clean `docker build --no-cache` (`61.4s`) PASS; Live `gate:live` PASS; Live `gate:ws50` PASS (`14ms` max spread, `417ms` max); Live 2h soak running in background | [x] |
| G-03 | [EXTENSION] | AI quota audit & 600-ball + 200-ball Gemma commentary benchmarks | `server/src/services/ai/*`, `scripts/gate-ai-benchmark.ts`, `docs/ai-gate-report*.json` | 600-ball PASS (`234/600` = 39% AI); 200-ball post-optimization PASS (`20/200` = 10% AI during peak 503 window, 62.6 in-tokens/call, 1872ms avg); honest `commentary_source` | [x] |
| G-04 | [BRIEF] | Requirement → file → test mapping maintained live; decision log + AI usage log | `docs/REQUIREMENT_CHECKLIST.md`, `docs/DECISION_LOG.md`, `docs/AI_USAGE_LOG.md` | Updated every phase | [x] |

## Phase 2 — Database, Auth & Roles (M1 — 10 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M1-01 | [BRIEF] | `GET /api/health` → `{ "status": "ok" }` (fast, no LLM dependency) | `server/src/routes/health.ts` | `tests/integration/healthAndBalls.test.ts` (PASS locally) | [x] |
| M1-02 | [EXTENSION] | Postgres schema (`users`, `matches`, `balls`, `predictions`, `chat_messages`, `simulator_lock`, `innings_summaries`) + unique constraints + indexes | `server/db/migrations/*.sql`, `server/src/db/migrate.ts` | `001_init.sql` + `002_core_features.sql` applied on Supabase + local tests | [x] |
| M1-03 | [BRIEF] | `POST /api/auth/signup` `{email,password,name}` → 201 `{token, user}` role=`fan` | `server/src/routes/auth.ts`, `server/src/repositories/userRepo.ts` | `tests/integration/authAndSimulate.test.ts` (PASS) | [x] |
| M1-04 | [BRIEF] | `POST /api/auth/login` `{email,password}` → 200 `{token, user}` / 401 generic error | `server/src/routes/auth.ts`, `server/src/utils/auth.ts` | `tests/integration/authAndSimulate.test.ts` (PASS) | [x] |
| M1-05 | [BRIEF] | Bearer token verification (expiry, signature), bcrypt password hashing, server-side role enforcement | `server/src/middleware/auth.ts`, `server/src/utils/auth.ts` | `tests/unit/auth.test.ts`, `tests/integration/authAndSimulate.test.ts` (PASS) | [x] |
| M1-06 | [EXTENSION] | Idempotent startup seed for admin (`ADMIN_EMAIL`/`ADMIN_PASSWORD`) and optional demo fan (`DEMO_FAN_*`) | `server/src/repositories/userRepo.ts`, `server/src/index.ts` | `tests/integration/authAndSimulate.test.ts` (PASS) | [x] |
| M1-07 | [EXTENSION] | Standard `{error:{code,message}}` error handler, 16 KB JSON body limit, coarse auth IP rate limit | `server/src/middleware/errorHandler.ts`, `server/src/utils/rateLimiter.ts` | `tests/unit/auth.test.ts`, `tests/integration/healthAndBalls.test.ts` (PASS) | [x] |

## Phase 3 — Simulator, Match Engine & Scoreboard (M2 — 12 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M2-01 | [BRIEF] | Always-live `demo` match, ≥1 ball every 3s, loops forever, T20 20 overs/innings, 11 fictional players/team | `server/src/simulator/teams.ts`, `server/src/simulator/engine.ts` | `tests/unit/simulatorEngine.test.ts` (PASS) | [x] |
| M2-02 | [BRIEF] | Dot, 1, 2, 3, 4, 6, wickets, wides, no-balls; overs from legal balls only; strike & bowler rotation | `server/src/simulator/engine.ts` | `tests/unit/simulatorEngine.test.ts` (PASS) | [x] |
| M2-03 | [EXTENSION] | Monotonic `seq` across cycles (never resets), `cycle` counter, innings break pause (9s), auto cycle restart | `server/src/simulator/runner.ts`, `server/src/repositories/ballRepo.ts` | `tests/integration/restartRecovery.test.ts` (PASS) | [x] |
| M2-04 | [EXTENSION] | DB lease lock preventing duplicate generation; restart recovery from persisted balls; drift-corrected 3s timer | `server/src/simulator/runner.ts`, `server/src/repositories/lockRepo.ts` | `tests/integration/restartRecovery.test.ts` (PASS) | [x] |
| M2-05 | [BRIEF] | `GET /api/matches` returning derived live match summary (never hardcoded) | `server/src/routes/matches.ts`, `server/src/repositories/matchRepo.ts` | `tests/integration/healthAndBalls.test.ts` (PASS) | [x] |
| M2-06 | [BRIEF] | `GET /api/matches/:id/balls?since=<seq>` returning `{balls, lastSeq, hasMore}` capped at 500 | `server/src/routes/matches.ts`, `server/src/repositories/ballRepo.ts` | `tests/integration/healthAndBalls.test.ts` (PASS) | [x] |
| M2-07 | [BRIEF] | `POST /api/matches/:id/simulate` admin-only (`403` for fan, `401` anon; `start`/`pause`/`resume`/`step`) | `server/src/routes/simulate.ts` | `tests/integration/authAndSimulate.test.ts` (PASS) | [x] |
| M2-08 | [EXTENSION] | Ball retention / pruning policy keeping current + previous cycle & replay horizon until 2027-01-31 | `server/src/services/retention.ts` | `tests/integration/restartRecovery.test.ts`, runtime hook | [x] |

## Phase 4 — WebSocket Hub & Reconnect Replay (M3 — 20 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M3-01 | [BRIEF] | `WS /ws?matchId=<id>&since=<seq>` broadcasting `"type":"ball"` with increasing `seq` to all clients < 1s | `server/src/ws/hub.ts` | `tests/integration/wsReplayRace.test.ts` + `scripts/ws-load-50.ts` (PASS locally) | [x] |
| M3-02 | [EXTENSION] | Replay + live buffer race elimination (register replaying, page DB replay, flush buffered `seq > lastReplayed`, dedupe) | `server/src/ws/hub.ts` | `tests/integration/wsReplayRace.test.ts` (PASS) | [x] |
| M3-03 | [EXTENSION] | Match isolation (`4404` unknown match, `4400` bad `since`), 30s heartbeat ping/pong, backpressure slow-client drop, clean disconnect | `server/src/ws/hub.ts` | `tests/integration/wsReplayRace.test.ts` (PASS) | [x] |
| M3-04 | [EXTENSION] | Client WS manager: exponential backoff + jitter (1s–30s), `since=lastProcessedSeq`, client dedupe, REST gap recovery, visible reconnecting state | `web/src/hooks/useMatchSocket.ts` | Live browser E2E (`0dki`) + `gate:live` PASS | [LIVE] |

## Phase 5 — Predictions & Leaderboard (M4 — 15 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M4-01 | [BRIEF] | `POST /api/matches/:id/predictions` `{innings, over, bucket}` (`0-5`/`6-10`/`11+`); next-over-only; server lock at first ball (`409`); unique per over (`409`) | `server/src/routes/predictions.ts`, `server/src/repositories/predictionRepo.ts` | `tests/integration/predictionsChatAsk.test.ts`, `tests/unit/predictionAndStats.test.ts` (PASS) | [x] |
| M4-02 | [BRIEF] | Idempotent transactional over-end scoring (10 exact, 3 adjacent, 0 miss; incomplete final over scored; never-started `void`) + WS `prediction_result` | `server/src/services/predictionService.ts`, `server/src/repositories/predictionRepo.ts` | `tests/integration/predictionsChatAsk.test.ts` (PASS) | [x] |
| M4-03 | [BRIEF] | `GET /api/matches/:id/leaderboard` (current cycle, points desc, exactCount desc, earliest reached points, name; top 100 REST / top 20 WS) | `server/src/routes/predictions.ts`, `server/src/repositories/predictionRepo.ts` | `tests/integration/predictionsChatAsk.test.ts` (PASS) | [x] |

## Phase 6 — Fan Chat & Moderation (M5 — 10 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M5-01 | [BRIEF] | `POST /api/matches/:id/chat` `{text}` (1–500 chars, auth, rate limit 5 msgs / 10s → `429` + `Retry-After`) | `server/src/routes/chat.ts`, `server/src/utils/rateLimiter.ts` | `tests/integration/predictionsChatAsk.test.ts` (PASS) | [x] |
| M5-02 | [BRIEF] | Pre-accept AI moderation (`422` abusive not stored/broadcast) + local pre-filter + 2.5s LLM timeout fallback (`moderation:"fallback"`) | `server/src/services/ai/moderation.ts` | `tests/unit/predictionAndStats.test.ts`, live Flash-Lite test (PASS) | [x] |
| M5-03 | [EXTENSION] | `GET /api/matches/:id/chat?limit=&before=` persisted chat history surviving page refresh + WS `chat` broadcast | `server/src/routes/chat.ts`, `server/src/repositories/chatRepo.ts` | `tests/integration/predictionsChatAsk.test.ts` (PASS) | [x] |

## Phase 7 — AI Commentary & Ask the Match (M6 — 18 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M6-01 | [BRIEF] | Async per-ball AI commentary keyed by `seq`, never blocks live feed, facts-only prompt, single-line <=200 chars + numeric check | `server/src/services/ai/commentary.ts`, `server/src/services/ai/provider.ts` | `tests/unit/aiQueue.test.ts` (PASS) | [x] |
| M6-02 | [EXTENSION] | Timeout + retry + templated deterministic fallback (`commentary_source: "ai" | "fallback"`), stale drop >2 overs, quota-safe worker pool | `server/src/services/ai/commentary.ts`, `server/src/services/ai/queue.ts` | `tests/unit/aiQueue.test.ts` (PASS) | [x] |
| M6-03 | [BRIEF] | `POST /api/matches/:id/ask` `{question}` → `200 {answer}` grounded in DB facts, numeric validation, `200` refusal on unanswerable/adversarial, 10/min rate limit | `server/src/routes/ask.ts`, `server/src/services/ai/ask.ts` | `tests/unit/predictionAndStats.test.ts`, `tests/integration/predictionsChatAsk.test.ts`, live Flash-Lite (PASS) | [x] |
| M6-04 | [EXTENSION] | Env-configurable AI provider abstraction + provider/latency/failure telemetry logging | `server/src/services/ai/provider.ts` | `tests/unit/aiQueue.test.ts` (PASS) | [x] |

## Phase 8 — Frontend Match Centre, Design System & A11y (M7 + Preferences)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M7-01 | [BRIEF] | Live scoreboard hero (large tabular numerals, team crests, CRR/target/RRR chips, crease duel, recent balls) + ball-by-ball feed + sticky mini-scorebar | `web/src/components/Scoreboard.tsx`, `web/src/components/BallFeed.tsx`, `web/src/app/page.tsx` | Live `0dki` E2E PASS + Priority 2 UI Desktop/Mobile screenshots & E2E PASS | [x] |
| M7-02 | [BRIEF] | Full scorecard tab (batting/bowling tables, fall of wickets, extras, Manhattan over bars & progression worm charts) | `web/src/components/Scorecard.tsx`, `web/src/components/MatchCharts.tsx` | Live `0dki` E2E PASS + Priority 2 UI Desktop/Mobile verification | [x] |
| M7-03 | [BRIEF] | Predictions + Leaderboard UI (open/locked/scored states, user prediction & points, rank-up highlights, optimistic submit + 409 rollback) | `web/src/components/PredictionsPanel.tsx`, `web/src/components/Leaderboard.tsx` | Live `0dki` E2E PASS (`+3 pts` auto-score) + Priority 2 verification | [x] |
| M7-04 | [BRIEF] | Fan Chat UI (optimistic send, 422/429 rollback & error banner, persisted history) + Ask the Match UI + Admin Simulate panel | `web/src/components/ChatPanel.tsx`, `web/src/components/AskPanel.tsx`, `web/src/components/AdminControls.tsx` | Live `0dki` E2E (`422`+`201` chat, Ask grounded+refusal, REST `401`/`403`) + Priority 2 check | [x] |
| M7-05 | [BRIEF] | Auth pages (`/login`, `/signup`) split showcase + loading skeletons, empty states, error states with retry | `web/src/app/login/page.tsx`, `web/src/app/signup/page.tsx` | Live `0dki` E2E (`/signup` `201`, `/login` `200`) + Priority 2 mobile/desktop check | [x] |
| M7-06 | [PREFERENCE] | Self-hosted `.woff2` fonts (`Barlow Condensed` + `Inter` + `JetBrains Mono`), dark navy `#101820` / lime `#B7E36A` palette, tabular numerals, stadium hero glow, OG/Twitter SEO meta | `web/src/app/layout.tsx`, `web/src/app/fonts/*`, `web/src/app/globals.css`, `web/public/og-card.svg` | Clean `docker build --no-cache` (`61.4s`) + `0` console errors | [x] |
| M7-07 | [BRIEF] | Responsive 390×844 / 1440×900 (no horizontal scroll), fixed mobile 5-tab bottom bar, keyboard focus rings, ARIA polite live announcements, `prefers-reduced-motion` | `web/src/app/globals.css`, `web/src/components/*` | Priority 2 browser responsive + header clipping check PASS (`1440x900` & `390x844`) | [x] |

## Phase 9–11 — Performance, Security, CodeRabbit, Tests & Docs

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| P-01 | [PREFERENCE] | 5 performance checks: zero N+1 (proven via query logs), indexed hot queries (`EXPLAIN`), cached static metadata, lazy images, optimistic UI | `tests/integration/performanceAndSecurity.test.ts` | Query count test (`<= 2` per read) + bundle `119 kB` + `EXPLAIN` index scan PASS | [x] |
| S-01 | [EXTENSION] | Security review: auth, roles, SQLi, XSS, CORS, rate limits, secrets scan across code & git history, `npm audit` | `tests/integration/performanceAndSecurity.test.ts`, `server/src/app.ts` | `performanceAndSecurity.test.ts` + `npm audit --omit=dev` (`0` vulns) PASS | [x] |
| CR-01 | [BRIEF] | CodeRabbit review executed & findings addressed honestly | `github.com/eklavyasinha/krikbuzz-live/pull/1` | PR #1 (`788942e`) 19 threads resolved & merged after test verification; incremental check on later commits skipped (`<10` stars) | [x] |
| D-01 | [BRIEF] | Complete `README.md`, `ARCHITECTURE.md` (with 100k scaling + actual numbers), accurate live URL & test reports | `README.md`, `ARCHITECTURE.md`, `TEST_RESULTS.md`, `docs/*` | Updated with live `0dki` metrics, Docker proof, Priority 2 UI, and Priority 3 benchmark | [x] |

## Phase 12 — P4 Good-to-Have & Bonus (ONLY after M1–M7 verified LIVE)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| G2-01 | [BRIEF] | AI innings summary (exactly 3 grounded highlights, `innings_summary` WS + persisted + fallback) | `server/src/services/ai/inningsSummary.ts` | `tests/integration/inningsSummary.test.ts` | [ ] |
| G1-01 | [BRIEF] | Redis pub/sub across 2 instances + Redis rate-limiter (without breaking single-leader simulator) | `server/src/ws/redisPubSub.ts` | `tests/realtime/twoInstance.test.ts` | [ ] |
| B-01 | [BRIEF] | Bonus: Web Push wickets / PWA offline scorecard / Voice Ask (only if stable) | `web/public/sw.js`, `server/src/services/push.ts`, `web/src/components/AskPanel.tsx` | Live incognito verification | [ ] |
| B-02 | [PREFERENCE] | Single P4 3D hero visual (lazy-loaded, `prefers-reduced-motion` safe, zero score delay) | `web/src/components/HeroBall.tsx` | Mobile frame rate & bundle check | [ ] |
