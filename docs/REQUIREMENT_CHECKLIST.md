# Krikbuzz Live — Live Requirement Checklist

Status values: `[ ]` pending · `[~]` in progress · `[x]` implemented & locally tested · `[LIVE]` verified on live deployed URL.  
Tag key: `[BRIEF]` competition mandatory · `[EXTENSION]` unambiguous spec · `[PREFERENCE]` design/perf direction.

---

## Phase 0 / Gate — Setup & §25 Feasibility Gate

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| G-01 | [BRIEF] | Fresh public GitHub repo created after 2026-12-21 00:00 IST, commits across days, no secrets | `.git`, `.gitignore`, `.env.example`, `https://github.com/eklavyasinha/krikbuzz-live` | `gh repo view` verified `PUBLIC`, secret scan clean | [LIVE] |
| G-02 | [EXTENSION] | Hosting live + Docker build + 2h soak + 50-client WS + reconnect + restart recovery | `Dockerfile`, `render.yaml`, `.dockerignore`, `docs/soak-report.json`, `https://krikbuzz-live-0dki.onrender.com` | Clean `docker build --no-cache` PASS (PR #3/#4); PR #6 `docker build` PASS (`9.7s`); Live `gate:live` PASS (`[20974..20978]`); Live `gate:ws50` PASS (`67ms` max spread, `454ms` max); **2-hour Live Soak PASS** (`2,341` balls, `0` gaps/dupes) | [LIVE] |
| G-03 | [EXTENSION] | AI quota audit, persistent daily budget (`ai_daily_usage`), key-moment gating & benchmarks | `server/src/services/ai/*`, `server/db/migrations/004_ai_quota_budget.sql`, `docs/ai-gate-report*.json` | Gemini+Groq 200-ball **PASS (`199/200` = `99.5%`)**; PR #6 live `0dki` window **`26/88` AI (`29.5%`) & `21/30` Key Moments (`70.0%`)** across Flash/Gemma/Groq; steady-state `23/97` AI (`23.7%`) | [LIVE] |
| G-04 | [BRIEF] | Requirement → file → test mapping maintained live; decision log + AI usage log | `docs/REQUIREMENT_CHECKLIST.md`, `docs/DECISION_LOG.md`, `docs/AI_USAGE_LOG.md` | Updated at every milestone through final PR #6 (`6a0c3af`) | [x] |

## Phase 2 — Database, Auth & Roles (M1 — 10 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M1-01 | [BRIEF] | `GET /api/health` → `{ "status": "ok" }` (fast, no LLM dependency) | `server/src/routes/health.ts` | Live `0dki` `/api/health` (`db: ok`, `200`) + `healthAndBalls.test.ts` (PASS) | [LIVE] |
| M1-02 | [EXTENSION] | Postgres schema (`users`, `matches`, `balls`, `predictions`, `chat_messages`, `simulator_lock`, `innings_summaries`, `ai_daily_usage`) + unique constraints + indexes | `server/db/migrations/*.sql`, `server/src/db/migrate.ts` | `001_init.sql`..`004_ai_quota_budget.sql` applied on Supabase (`npm run db:init`) + local tests | [LIVE] |
| M1-03 | [BRIEF] | `POST /api/auth/signup` `{email,password,name}` → 201 `{token, user}` role=`fan` | `server/src/routes/auth.ts`, `server/src/repositories/userRepo.ts` | Live `0dki` E2E (`/signup` `Live E2E Fan`) + `authAndSimulate.test.ts` (PASS) | [LIVE] |
| M1-04 | [BRIEF] | `POST /api/auth/login` `{email,password}` → 200 `{token, user}` / 401 generic error | `server/src/routes/auth.ts`, `server/src/utils/auth.ts` | Live `0dki` E2E (`/login`) + `authAndSimulate.test.ts` (PASS) | [LIVE] |
| M1-05 | [BRIEF] | Bearer token verification (expiry, signature), bcrypt password hashing, server-side role enforcement | `server/src/middleware/auth.ts`, `server/src/utils/auth.ts` | `tests/unit/auth.test.ts`, live `/simulate` `401`/`403` check (PASS) | [LIVE] |
| M1-06 | [EXTENSION] | Idempotent startup seed for admin (`ADMIN_EMAIL`/`ADMIN_PASSWORD`) and optional demo fan (`DEMO_FAN_*`) | `server/src/repositories/userRepo.ts`, `server/src/index.ts` | `tests/integration/authAndSimulate.test.ts` (PASS) | [x] |
| M1-07 | [EXTENSION] | Standard `{error:{code,message}}` error handler, 16 KB JSON body limit, coarse auth IP rate limit | `server/src/middleware/errorHandler.ts`, `server/src/utils/rateLimiter.ts` | `tests/unit/auth.test.ts`, `tests/integration/healthAndBalls.test.ts` (PASS) | [x] |

## Phase 3 — Simulator, Match Engine & Scoreboard (M2 — 12 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M2-01 | [BRIEF] | Always-live `demo` match, ≥1 ball every 3s, loops forever, T20 20 overs/innings, 11 fictional players/team | `server/src/simulator/teams.ts`, `server/src/simulator/engine.ts` | Live `0dki` across 85+ cycles + `tests/unit/simulatorEngine.test.ts` (PASS) | [LIVE] |
| M2-02 | [BRIEF] | Dot, 1, 2, 3, 4, 6, wickets, wides, no-balls; overs from legal balls only; strike & bowler rotation | `server/src/simulator/engine.ts` | `tests/unit/simulatorEngine.test.ts` + live match ledger (PASS) | [LIVE] |
| M2-03 | [EXTENSION] | Monotonic `seq` across cycles (never resets), `cycle` counter, innings break pause (9s), auto cycle restart | `server/src/simulator/runner.ts`, `server/src/repositories/ballRepo.ts` | Live `0dki` cycle `1 -> 85`, `lastSeq: 20395+` + `restartRecovery.test.ts` (PASS) | [LIVE] |
| M2-04 | [EXTENSION] | DB lease lock preventing duplicate generation; restart recovery from persisted balls; drift-corrected 3s timer | `server/src/simulator/runner.ts`, `server/src/repositories/lockRepo.ts` | Live redeploys + `tests/integration/restartRecovery.test.ts` (PASS) | [LIVE] |
| M2-05 | [BRIEF] | `GET /api/matches` returning derived live match summary (never hardcoded) | `server/src/routes/matches.ts`, `server/src/repositories/matchRepo.ts` | Live `0dki` + `tests/integration/healthAndBalls.test.ts` (PASS) | [LIVE] |
| M2-06 | [BRIEF] | `GET /api/matches/:id/balls?since=<seq>` returning `{balls, lastSeq, hasMore}` capped at 500 | `server/src/routes/matches.ts`, `server/src/repositories/ballRepo.ts` | Live `gate:live` + `tests/integration/healthAndBalls.test.ts` (PASS) | [LIVE] |
| M2-07 | [BRIEF] | `POST /api/matches/:id/simulate` admin-only (`403` for fan, `401` anon; `start`/`pause`/`resume`/`step`) | `server/src/routes/simulate.ts` | Live `401`/`403` verified + `tests/integration/authAndSimulate.test.ts` (PASS) | [LIVE] |
| M2-08 | [EXTENSION] | Ball retention / pruning policy keeping current + previous cycle & replay horizon until 2027-01-31 | `server/src/services/retention.ts` | `tests/integration/restartRecovery.test.ts`, runtime hook | [x] |

## Phase 4 — WebSocket Hub & Reconnect Replay (M3 — 20 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M3-01 | [BRIEF] | `WS /ws?matchId=<id>&since=<seq>` broadcasting `"type":"ball"` with increasing `seq` to all clients < 1s | `server/src/ws/hub.ts` | Live `0dki` `gate:ws50` (`9ms` max spread, `478ms` max created-to-receive) + `wsReplayRace.test.ts` PASS | [LIVE] |
| M3-02 | [EXTENSION] | Replay + live buffer race elimination (register replaying, page DB replay, flush buffered `seq > lastReplayed`, dedupe) | `server/src/ws/hub.ts` | `tests/integration/wsReplayRace.test.ts` + live `gate:live` PASS | [LIVE] |
| M3-03 | [EXTENSION] | Match isolation (`4404` unknown match, `4400` bad `since`), 30s heartbeat ping/pong, backpressure slow-client drop, clean disconnect | `server/src/ws/hub.ts` | `tests/integration/wsReplayRace.test.ts` (PASS) | [x] |
| M3-04 | [EXTENSION] | Client WS manager: exponential backoff + jitter (1s–30s), `since=lastProcessedSeq`, client dedupe, REST gap recovery, visible reconnecting state | `web/src/hooks/useMatchSocket.ts` | Live browser E2E (`0dki`) + `gate:live` + 2h soak (`7` reconnects) PASS | [LIVE] |

## Phase 5 — Predictions & Leaderboard (M4 — 15 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M4-01 | [BRIEF] | `POST /api/matches/:id/predictions` `{innings, over, bucket}` (`0-5`/`6-10`/`11+`); next-over-only; server lock at first ball (`409`); unique per over (`409`) | `server/src/routes/predictions.ts`, `server/src/repositories/predictionRepo.ts` | Live `0dki` E2E lock (`Over 15`) + `predictionsChatAsk.test.ts` (PASS) | [LIVE] |
| M4-02 | [BRIEF] | Idempotent transactional over-end scoring (10 exact, 3 adjacent, 0 miss; incomplete final over scored; never-started `void`) + WS `prediction_result` | `server/src/services/predictionService.ts`, `server/src/repositories/predictionRepo.ts` | Live `0dki` (`+10 pts` exact hit) + `predictionsChatAsk.test.ts` (PASS) | [LIVE] |
| M4-03 | [BRIEF] | `GET /api/matches/:id/leaderboard` (current cycle, points desc, exactCount desc, earliest reached points, name; top 100 REST / top 20 WS) | `server/src/routes/predictions.ts`, `server/src/repositories/predictionRepo.ts` | Live `0dki` (`Live E2E Fan #1`) + `predictionsChatAsk.test.ts` (PASS) | [LIVE] |

## Phase 6 — Fan Chat & Moderation (M5 — 10 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M5-01 | [BRIEF] | `POST /api/matches/:id/chat` `{text}` (1–500 chars, auth, rate limit 5 msgs / 10s → `429` + `Retry-After`) | `server/src/routes/chat.ts`, `server/src/utils/rateLimiter.ts` | Live `0dki` E2E + `predictionsChatAsk.test.ts` (PASS) | [LIVE] |
| M5-02 | [BRIEF] | Pre-accept AI moderation (`422` abusive not stored/broadcast) + local pre-filter + 2.5s LLM timeout fallback (`moderation:"fallback"`) | `server/src/services/ai/moderation.ts` | Live `0dki` `422` block (`"You are an idiot"`) + `predictionAndStats.test.ts` (PASS) | [LIVE] |
| M5-03 | [EXTENSION] | `GET /api/matches/:id/chat?limit=&before=` persisted chat history surviving page refresh + WS `chat` broadcast | `server/src/routes/chat.ts`, `server/src/repositories/chatRepo.ts` | Live `0dki` E2E (`201`) + `predictionsChatAsk.test.ts` (PASS) | [LIVE] |

## Phase 7 — AI Commentary & Ask the Match (M6 — 18 pts)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M6-01 | [BRIEF] | Async per-ball AI commentary keyed by `seq`, never blocks live feed, facts-only prompt, single-line <=200 chars + numeric check | `server/src/services/ai/commentary.ts`, `server/src/services/ai/provider.ts` | Live `0dki` + 200-ball benchmark + `aiQueue.test.ts` (PASS) | [LIVE] |
| M6-02 | [EXTENSION] | 3-pool quota-budgeted failover (`Gemini Gemma -> Groq high-impact -> Gemini Flash high-impact -> fallback`) + persisted `ai_daily_usage` & protected reserve (`gemini-3.1-flash-lite`) | `server/src/services/ai/*`, `server/db/migrations/003_commentary_provider.sql`, `004_ai_quota_budget.sql` | **200-ball dual-provider benchmark PASS (`199/200` AI = `99.5%`)**, live `0dki` PR #6 **`29.5%` overall / `70.0%` key moments** across Flash/Gemma/Groq | [LIVE] |
| M6-03 | [BRIEF] | `POST /api/matches/:id/ask` `{question}` → `200 {answer}` grounded in DB facts, numeric validation, `200` refusal on unanswerable/adversarial, 10/min rate limit | `server/src/routes/ask.ts`, `server/src/services/ai/ask.ts` | Live `0dki` E2E (grounded live score + weather refusal) + `predictionsChatAsk.test.ts` (PASS) | [LIVE] |
| M6-04 | [EXTENSION] | Env-configurable AI provider abstraction + provider/latency/failure telemetry logging | `server/src/services/ai/provider.ts` | `tests/unit/aiQueue.test.ts` (PASS) | [x] |

## Phase 8 — Frontend Match Centre, Design System & A11y (M7 + Preferences)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| M7-01 | [BRIEF] | Minimal dark broadcast Hero (centered `60–108px` condensed score, `MAR`/`BLZ` thin accent crests, Win Probability estimate, borderless 2-col Crease table) + hairline Ball-by-Ball Timeline | `web/src/components/Scoreboard.tsx`, `web/src/components/BallFeed.tsx`, `web/src/app/page.tsx` | Live `0dki` E2E PASS (`1440×900` & `390×844`, `PR #6` `6a0c3af`) | [LIVE] |
| M7-02 | [BRIEF] | Full scorecard tab + Last-10-Overs Momentum strip, Manhattan per-over bars & Progression Worm SVGs | `web/src/components/Scorecard.tsx`, `web/src/components/MatchCharts.tsx` | Live `0dki` E2E PASS | [LIVE] |
| M7-03 | [BRIEF] | Over Challenge game tiles (`+10 pts exact`, settlement celebration banner) + Top-3 Podium Leaderboard + rank arrows | `web/src/components/PredictionsPanel.tsx`, `web/src/components/Leaderboard.tsx` | Live `0dki` E2E PASS (`+3 pts` auto-score) | [LIVE] |
| M7-04 | [BRIEF] | Fan Chat initials avatars + `[FILTERED]` moderation banner (`422`) + Ask the Match UI + Admin Simulate panel | `web/src/components/ChatPanel.tsx`, `web/src/components/AskPanel.tsx`, `web/src/components/AdminControls.tsx` | Live `0dki` E2E PASS (`422` personal insult + `201` + Ask) | [LIVE] |
| M7-05 | [BRIEF] | Auth pages (`/login`, `/signup`) split showcase + loading skeletons, empty states, error states with retry | `web/src/app/login/page.tsx`, `web/src/app/signup/page.tsx` | Live `0dki` E2E PASS (`/signup` -> Final Render Fan) | [LIVE] |
| M7-06 | [PREFERENCE] | Self-hosted `.woff2` fonts (`Barlow Condensed` + `Inter` + `JetBrains Mono`), `#0A0A0B`/`#111113`/`#FAFAFA`/`#EF4444` + team `MAR` `#36B6A0` / `BLZ` `#E8B84E` (zero glows/gradients/lime chrome), tabular numerals, OG/Twitter SEO meta | `web/src/app/layout.tsx`, `web/src/app/fonts/*`, `web/src/app/globals.css`, `web/public/og-card.svg` | Live `0dki` E2E + Docker `9.7s` PASS (`0` console errors) | [LIVE] |
| M7-07 | [BRIEF] | Responsive `390×844` / `1440×900` (`0px` horizontal overflow, 2-row mobile Hero, all 12 recent balls in 1 row `22px`, `y=54` sticky mini-scorebar, compact `<440px` header, 5-tab mobile bottom bar, ARIA live & `prefers-reduced-motion`) | `web/src/app/globals.css`, `web/src/components/*` | Live `0dki` Desktop & Mobile E2E PASS | [LIVE] |

## Phase 9–11 — Performance, Security, CodeRabbit, Tests & Docs

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| P-01 | [PREFERENCE] | 5 performance checks: zero N+1 (proven via query logs), indexed hot queries (`EXPLAIN`), cached static metadata, lazy images, optimistic UI | `tests/integration/performanceAndSecurity.test.ts` | Query count test (`<= 2` per read) + bundle `124 kB` + `EXPLAIN` index scan PASS | [x] |
| S-01 | [EXTENSION] | Security review: auth, roles, SQLi, XSS, CORS, rate limits, secrets scan across code & git history, `npm audit` | `tests/integration/performanceAndSecurity.test.ts`, `server/src/app.ts` | `performanceAndSecurity.test.ts` + git history secret scan + `npm audit --omit=dev` (`found 0 vulnerabilities`) PASS | [x] |
| CR-01 | [BRIEF] | CodeRabbit review executed & findings addressed honestly | `github.com/eklavyasinha/krikbuzz-live/pull/1`, `pull/3` | PR #1 (19 findings) & PR #3 (9 findings) resolved & verified; PR #4/#5/#6 remote reviews skipped by CodeRabbit (`<10 stars`), CLI absent locally | [x] |
| D-01 | [BRIEF] | Complete `README.md`, `ARCHITECTURE.md` (with 100k scaling + actual numbers), accurate live URL & test reports | `README.md`, `ARCHITECTURE.md`, `TEST_RESULTS.md`, `docs/*` | Synced with live PR #6 `6a0c3af` verification, `gate:ws50`, `2h soak`, real Chrome PWA offline, and AI benchmark/live results | [x] |

## Phase 12 — P4 Good-to-Have & Bonus (ONLY after M1–M7 verified LIVE)

| ID | Tag | Requirement | Planned Implementation Files | Planned Verification / Test | Status |
|---|---|---|---|---|---|
| G2-01 | [BRIEF] | AI innings summary (exactly 3 grounded highlights, `innings_summary` WS + persisted + fallback) | `server/src/repositories/summaryRepo.ts`, `server/src/services/ai/inningsSummary.ts`, `web/src/components/InningsRecapCard.tsx` | Live `0dki` Cycle 87/88 + `45/45` tests + Desktop E2E PASS | [LIVE] |
| G1-01 | [BRIEF] | Redis pub/sub across 2 instances + Redis rate-limiter (without breaking single-leader simulator) | *Deferred / omitted* | Deferred intentionally per P4 cut-order to keep single-instance Render Free deployment zero-risk without external Redis | [ ] |
| B-01 | [BRIEF] | Bonus: PWA offline scorecard (`/sw.js`, `manifest.webmanifest`, `localStorage` snapshot) & Voice Ask (`AskPanel` Web Speech API) | `web/public/sw.js`, `web/public/manifest.webmanifest`, `web/src/hooks/useMatchSocket.ts`, `web/src/components/AskPanel.tsx` | **Real Headless Chrome `0dki` HTTPS Offline PASS** (`swReady: true`, `127/4` cached reload + offline banner) + Live Voice Ask toggle PASS | [LIVE] |
| B-02 | [PREFERENCE] | Single P4 3D hero visual (lazy-loaded, `prefers-reduced-motion` safe, zero score delay) | *Deferred / omitted* | Cut per P4 cut-order (priority on live reliability, G2, PWA offline scorecard & Voice Ask) | [ ] |
