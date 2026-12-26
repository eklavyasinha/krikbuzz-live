# Krikbuzz Live — Live Requirement Checklist

Status values: `[ ]` deferred/omitted · `[x]` implemented & locally tested · `[LIVE]` verified on live deployed URL (`https://krikbuzz-live-0dki.onrender.com`, commit `0e9470a`).  
Tag key: `[BRIEF]` competition mandatory · `[EXTENSION]` unambiguous spec · `[PREFERENCE]` design/perf direction.

---

## Phase 0 / Gate — Setup & Feasibility Gate

| ID | Tag | Requirement | Implementation Files | Latest Verification / Evidence | Status |
|---|---|---|---|---|---|
| G-01 | [BRIEF] | Fresh public GitHub repo created after 2026-12-21 00:00 IST, multi-day commits, zero secrets | `.git`, `.gitignore`, `.env.example`, `github.com/eklavyasinha/krikbuzz-live` | `gh repo view`: `PUBLIC`, `createdAt: 2026-12-24T12:52:34Z`, secret scan clean | [LIVE] |
| G-02 | [EXTENSION] | Render live deploy + Docker `--no-cache` build + 2h soak + 50-client WS + reconnect replay + recovery | `Dockerfile`, `render.yaml`, `.dockerignore`, `docs/soak-report.json` | Docker `--no-cache` **`52.8s`** (`0e9470a`), Live `0e9470a`: `gate:live` PASS (`[58441..58443]`), `gate:ws50` PASS (`5–6 ms` spread), **2h Live Soak PASS** (`2,341` balls, `0` gaps/dupes) | [LIVE] |
| G-03 | [EXTENSION] | OmniRoute parallel AI router, IST-weighted budget (`ai_daily_usage`), OpenRouter `:free` + Flash + Groq + Gemma pools | `server/src/services/ai/*`, `server/db/migrations/004_ai_quota_budget.sql` | Gemini+Groq benchmark **`199/200` (`99.5%`)**; Live `8ddedf8` IST evening: **`96.2%` Key Moments (`76/79`) / `43.5%` overall (`87/200`)**; Live `0e9470a` late-night `23:42–23:52 IST`: `11.1%` Key Moments (`9/81`) / `7.0%` overall (`14/200`) with `0` truncations | [LIVE] |
| G-04 | [BRIEF] | Requirement checklist, engineering decision log & AI usage log synced with live evidence | `docs/REQUIREMENT_CHECKLIST.md`, `docs/DECISION_LOG.md`, `docs/AI_USAGE_LOG.md` | Synced through `0e9470a` live verification (`51/51` tests) | [LIVE] |

## Phase 2 — Database, Auth & Roles (M1 — 10 pts)

| ID | Tag | Requirement | Implementation Files | Latest Verification / Evidence | Status |
|---|---|---|---|---|---|
| M1-01 | [BRIEF] | `GET /api/health` -> `{ "status": "ok" }` (fast, no LLM block) | `server/src/routes/health.ts` | Live `0dki` `0e9470a` (`status: ok`, `db: ok`, `simulatorStatus: running`) + `healthAndBalls.test.ts` | [LIVE] |
| M1-02 | [EXTENSION] | Postgres schema (`001`–`004` migrations) + unique constraints + hot indexes | `server/db/migrations/*.sql`, `server/src/db/migrate.ts` | Applied on Supabase Free PostgreSQL + verified in integration tests | [LIVE] |
| M1-03 | [BRIEF] | `POST /api/auth/signup` `{email,password,name}` -> `201 {token, user}` (`fan`) | `server/src/routes/auth.ts`, `server/src/repositories/userRepo.ts` | `authAndSimulate.test.ts` PASS + live `/signup` UI & API verified | [LIVE] |
| M1-04 | [BRIEF] | `POST /api/auth/login` `{email,password}` -> `200 {token, user}` / `401` generic error | `server/src/routes/auth.ts`, `server/src/utils/auth.ts` | Live `0dki` (`admin@krikbuzz.demo` `200`, `fan@krikbuzz.demo` `200`) + `/login` E2E PASS | [LIVE] |
| M1-05 | [BRIEF] | Bearer `HS256` token verification, `bcryptjs` hashing, RBAC (`admin` vs `fan`) | `server/src/middleware/auth.ts`, `server/src/utils/auth.ts` | Live `/simulate` -> `401` anon / `403` fan / `200` admin + `auth.test.ts` PASS | [LIVE] |
| M1-06 | [EXTENSION] | Idempotent startup seed synced cleanly without overwriting on reboot unless `RESET_SEED_PASSWORDS=true` | `server/src/repositories/userRepo.ts` | Synced `admin@krikbuzz.demo` & `fan@krikbuzz.demo` live (`200`) + `authAndSimulate.test.ts` | [LIVE] |
| M1-07 | [EXTENSION] | Structured error handler `{error:{code,message}}`, 16 KB JSON body cap, auth IP rate limits | `server/src/middleware/errorHandler.ts`, `server/src/utils/rateLimiter.ts` | `auth.test.ts` + `healthAndBalls.test.ts` PASS | [x] |

## Phase 3 — Simulator, Match Engine & Scoreboard (M2 — 12 pts)

| ID | Tag | Requirement | Implementation Files | Latest Verification / Evidence | Status |
|---|---|---|---|---|---|
| M2-01 | [BRIEF] | Always-live T20 `demo` match (Mumbai Mariners vs Bengaluru Blazers), >=1 ball every 3s, loops infinitely | `server/src/simulator/teams.ts`, `server/src/simulator/engine.ts` | Live `0dki` + 25-cycle full-innings & overlap-recovery tests (`48/48` tests PASS) | [LIVE] |
| M2-02 | [BRIEF] | Full outcomes (dots, 1–6, wickets, wides/no-balls, max 4 overs per bowler & exact 20 overs per innings, current bowler at 0.0) | `server/src/simulator/engine.ts`, `server/src/repositories/ballRepo.ts`, `server/src/services/matchStats.ts` | `simulatorEngine.test.ts` (`<= 24` bowler legal balls, `<= 120` inn legal balls + DB guard) & Cycle 117 Inn 1 exact `20.0` (`max 4.0` per bowler) verified live | [LIVE] |
| M2-03 | [EXTENSION] | Monotonic `seq` across cycles, innings break pause (9s), cycle rollover without seq reset | `server/src/simulator/runner.ts`, `server/src/repositories/ballRepo.ts` | Live `0dki` (`28278+`) + `restartRecovery.test.ts` PASS | [LIVE] |
| M2-04 | [EXTENSION] | DB lease lock (`simulator_lock`), clean shutdown drain awaiting active tick, crash/restart state reconstruction | `server/src/simulator/runner.ts`, `server/src/repositories/lockRepo.ts` | Verified across Render redeploys + `restartRecovery.test.ts` PASS | [LIVE] |
| M2-05 | [BRIEF] | `GET /api/matches` returning derived summary | `server/src/routes/matches.ts`, `server/src/repositories/matchRepo.ts` | Live `0dki` + `healthAndBalls.test.ts` PASS | [LIVE] |
| M2-06 | [BRIEF] | `GET /api/matches/:id/balls?since=<seq>` paginated (cap 500) | `server/src/routes/matches.ts`, `server/src/repositories/ballRepo.ts` | Live `gate:live` + `healthAndBalls.test.ts` PASS | [LIVE] |
| M2-07 | [BRIEF] | `POST /api/matches/:id/simulate` admin-only (`start`/`pause`/`resume`/`step`) | `server/src/routes/simulate.ts` | Live `401`/`403`/`200` RBAC verified + `authAndSimulate.test.ts` PASS | [LIVE] |
| M2-08 | [EXTENSION] | Retention pruning keeping active/recent cycles safely bounded | `server/src/services/retention.ts` | `restartRecovery.test.ts` + runtime hook | [x] |

## Phase 4 — WebSocket Hub & Reconnect Replay (M3 — 20 pts)

| ID | Tag | Requirement | Implementation Files | Latest Verification / Evidence | Status |
|---|---|---|---|---|---|
| M3-01 | [BRIEF] | `WS /ws?matchId=demo&since=<seq>` real-time broadcast `< 1s` across 50+ clients | `server/src/ws/hub.ts` | Live `0e9470a` `gate:ws50` **`5–6 ms` spread** (`466–554 ms` E2E, `0` gaps/dupes) | [LIVE] |
| M3-02 | [EXTENSION] | Buffered `replaying` handshake eliminating live-vs-replay race | `server/src/ws/hub.ts` | `wsReplayRace.test.ts` + live `gate:live` PASS | [LIVE] |
| M3-03 | [EXTENSION] | Match validation (`4404`), `since` check (`4400`), 30s heartbeat, slow-client backpressure drop | `server/src/ws/hub.ts` | `wsReplayRace.test.ts` PASS | [x] |
| M3-04 | [EXTENSION] | Client jittered backoff, dedupe, strict descending sort, REST gap recovery | `web/src/hooks/useMatchSocket.ts` | Live browser E2E + `gate:live` + 2h soak (`7` reconnects) PASS | [LIVE] |

## Phase 5 — Predictions & Leaderboard (M4 — 15 pts)

| ID | Tag | Requirement | Implementation Files | Latest Verification / Evidence | Status |
|---|---|---|---|---|---|
| M4-01 | [BRIEF] | `POST /api/matches/:id/predictions` next-over bucket (`0-5`/`6-10`/`11+`), 1st-ball lock (`409`), unique per over (`409`) | `server/src/routes/predictions.ts`, `server/src/repositories/predictionRepo.ts` | Live `2a07c54` E2E (`201`, `LOCKED ✓`, clean `locked` label) + `predictionsChatAsk.test.ts` | [LIVE] |
| M4-02 | [BRIEF] | Transactional over-end settlement (`+10`/`+3`/`0`/`void`) + `prediction_result` WS broadcast | `server/src/services/predictionService.ts`, `server/src/repositories/predictionRepo.ts` | `predictionsChatAsk.test.ts` + live settlement verified | [LIVE] |
| M4-03 | [BRIEF] | `GET /api/matches/:id/leaderboard` + inviting empty state banner | `web/src/components/Leaderboard.tsx`, `server/src/repositories/predictionRepo.ts` | Live `2a07c54` E2E (empty invite card & populated standings) + tests PASS | [LIVE] |

## Phase 6 — Fan Chat & Moderation (M5 — 10 pts)

| ID | Tag | Requirement | Implementation Files | Latest Verification / Evidence | Status |
|---|---|---|---|---|---|
| M5-01 | [BRIEF] | `POST /api/matches/:id/chat` (`1–500` chars, `5 msgs / 10s` `429` + `Retry-After`) | `server/src/routes/chat.ts`, `server/src/utils/rateLimiter.ts` | Live `2a07c54` E2E (`201` posted) + `predictionsChatAsk.test.ts` PASS | [LIVE] |
| M5-02 | [BRIEF] | Pre-accept AI moderation (`422` blocked abuse, local pre-filter, `2.5s` fallback) | `server/src/services/ai/moderation.ts` | Live `2a07c54` E2E (`"You are an idiot"` -> `422 [FILTERED] personal insult`) | [LIVE] |
| M5-03 | [EXTENSION] | `GET /api/matches/:id/chat` persisted tuple cursor pagination surviving reload | `server/src/routes/chat.ts`, `server/src/repositories/chatRepo.ts` | `predictionsChatAsk.test.ts` + live chat thread verified | [LIVE] |

## Phase 7 — AI Commentary & Ask the Match (M6 — 18 pts)

| ID | Tag | Requirement | Implementation Files | Latest Verification / Evidence | Status |
|---|---|---|---|---|---|
| M6-01 | [BRIEF] | Async commentary queue keyed by `seq`, complete-sentence & factual validator, `10s` orphan cleanup | `server/src/services/ai/commentary.ts`, `server/src/repositories/ballRepo.ts`, `web/src/components/BallFeed.tsx` | `aiQueue.test.ts` (`51/51`) + Live `0e9470a` (`0` truncations across 200 balls, `0` stuck shimmers) | [LIVE] |
| M6-02 | [EXTENSION] | OmniRoute 4-pool failover/racing (`Gemma -> Flash -> Groq -> OpenRouter :free -> fallback`) + protected `3.1-flash-lite` | `server/src/services/ai/*`, `server/db/migrations/004_ai_quota_budget.sql` | Dual-provider benchmark `99.5%` + Live `8ddedf8` (`43.5%` / `96.2%` Key) & `0e9470a` late-night (`7.0%` / `11.1%` Key) | [LIVE] |
| M6-03 | [BRIEF] | `POST /api/matches/:id/ask` strictly grounded in Postgres facts, interactive guest prompt chips, clean refusal (`200`), zero jargon | `server/src/routes/ask.ts`, `server/src/services/ai/ask.ts`, `web/src/components/AskPanel.tsx` | Live `0e9470a` E2E (`Sign in as a fan to ask: ...` verified on Desktop & Mobile + fan `200` grounded Ask) | [LIVE] |

## Phase 8–11 — Frontend Design Freeze, Security & Docs (M7 + Preferences)

| ID | Tag | Requirement | Implementation Files | Latest Verification / Evidence | Status |
|---|---|---|---|---|---|
| M7-01 | [BRIEF] | Light Editorial Broadcast UI (`#F6F4EF` + `#101828` Hero), calibrated Win Prob, dynamic IST date, immediate `Live` WS indicator, SVG `MAR`/`BLZ` club crests, `Last Over · Bowler` on over break, compact empty states | `web/src/components/Scoreboard.tsx`, `web/src/lib/liveScorecard.ts`, `web/src/hooks/useMatchSocket.ts`, `web/src/app/page.tsx`, `web/src/app/globals.css` | Live `0e9470a` `1440×900` & `390×844` PASS (`MAR 71% / 29% BLZ`, `26 Dec 2026`, immediate `Live`, `Last Over · Bowler`, `0` stuck shimmers) | [LIVE] |
| M7-02 | [BRIEF] | Full Scorecard (`c <fielder> b <bowler>` / `c & b` + clean `run out`) + `* in progress` Momentum/Manhattan/Worm SVGs strictly under `Scorecard & Charts` | `web/src/components/Scorecard.tsx`, `web/src/components/MatchCharts.tsx`, `server/src/services/matchStats.ts` | Live `0e9470a` `390×844` & `1440×900` PASS (`c Sahil Chatterjee b Harish Gowda`, `* in progress` clearing cleanly on over end) | [LIVE] |
| M7-03 | [PREFERENCE] | Self-hosted `.woff2` fonts, `prefers-reduced-motion`, flush `54px` mobile mini-scorebar, non-clipping 12 chips, 14-row compact feed & Ask telemetry cards | `web/src/app/fonts/*`, `web/src/components/BallFeed.tsx`, `web/src/components/AskPanel.tsx`, `web/src/app/globals.css` | Live `0e9470a` Mobile (`0px` horizontal overflow settled) & Desktop (`0` console errors, compact `45px` empty chat / `165.88px` leaderboard) + Docker `52.8s` PASS | [LIVE] |
| P-01 / S-01 | [EXTENSION] | Query count (`<= 2` per read), `EXPLAIN` index scans, `npm audit`, git secret scan, pristine DB cleanup | `tests/integration/performanceAndSecurity.test.ts` | `51/51` Vitest (`5.28s`) + `npm audit` `0` vulns + zero-secret git audit + clean Supabase DB | [x] |
| CR-01 / D-01 | [BRIEF] | CodeRabbit PR #1 & #3 resolved; docs/screenshots synced with live `0e9470a` metrics | `README.md`, `ARCHITECTURE.md`, `TEST_RESULTS.md`, `docs/*` | PR #1 (19) & PR #3 (9) resolved; live `0e9470a` docs & screenshots committed | [LIVE] |

## Phase 12 — Good-to-Have & Bonus Features

| ID | Tag | Requirement | Implementation Files | Latest Verification / Evidence | Status |
|---|---|---|---|---|---|
| G2-01 | [BRIEF] | AI innings summary (`innings_summaries`, 3 grounded highlights, `innings_summary` WS + UI recap card) | `server/src/services/ai/inningsSummary.ts`, `web/src/components/InningsRecapCard.tsx` | Live `0dki` verified (`Innings 1 Summary · AI Recap` visible in live feed/scorecard) + tests PASS | [LIVE] |
| G1-01 | [BRIEF] | Multi-instance Redis Pub/Sub horizontal scaling (`REDIS_URL`) | *Deferred / omitted* | Deferred intentionally to keep single-instance Render Free deployment simple without external Redis | [ ] |
| B-01 | [BRIEF] | PWA offline scorecard (`/sw.js`, `manifest.webmanifest`, `localStorage` snapshot) + Voice Ask | `web/public/sw.js`, `web/public/manifest.webmanifest`, `web/src/components/AskPanel.tsx` | PWA offline verified live on `0dki` during `PR #6` (`swReady: true`, cached reload PASS); Voice Ask code-verified (**PARTIAL** for hardware mic) | [LIVE] / PARTIAL |
| B-02 | [PREFERENCE] | Optional P4 3D Hero visual | *Deferred / omitted* | Omitted per P4 priority order in favor of reliability, Light Editorial UI, G2 & PWA | [ ] |
