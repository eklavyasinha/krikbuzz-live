# Krikbuzz Live — Engineering Decision Log

Maintain chronologically from Day 1 for the 15–20 minute AI walkthrough.

## 2026-12-24 — Initial Architecture & Tooling Decisions

1. **Single TypeScript Monolith (`Express` + `ws` + `pg` + Next.js static export in production)**
   - **Why:** The brief requires `< 1s` ball fan-out to 50+ concurrent WebSocket clients, an always-live 3-second simulator, and zero split-origin auth/WS fragility on free-tier hosting. Keeping API, WebSocket hub, simulator, and compiled frontend in one long-lived Node process gives in-memory direct fan-out after DB commit without extra network hops, runs cleanly within Render Free's 512 MB RAM budget, and stays straightforward to explain end-to-end.
   - **Alternative rejected:** Hosting backend on Vercel serverless (incompatible with persistent WS + 3s loop) or splitting backend and frontend across two free hosts (introduces CORS/WS URL divergence and cold-start skew).

2. **Raw Parameterized `pg` Queries + Numbered SQL Migrations (instead of Prisma/TypeORM)**
   - **Why:** Strict control over transactions (`BEGIN`/`COMMIT` for monotonic `seq` allocation and idempotent over scoring), `UNIQUE` constraint conflict handling (`23505` -> HTTP `409`), lease locks, explicit `EXPLAIN` index verification, and minimal memory overhead.

3. **Rejecting Render Free Postgres in Favor of Supabase Free PostgreSQL**
   - **Why:** Render Free PostgreSQL databases expire after 30 days, before the competition evaluation window ends (2027-01-31).

4. **AI SDK Choice (`@google/genai >= 3.8.0` + OpenAI-Compatible Adapters)**
   - **Why:** `@google/genai` (`3.12.0`) supports `gemma-4-26b-a4b-it`, Flash overflow models (`ThinkingLevel.MINIMAL`), and `gemini-3.1-flash-lite` cleanly behind one `AiProvider` interface alongside Groq and OpenRouter `:free` OpenAI-compatible adapters.

5. **Lease-Row Simulator Lock (`simulator_lock`) Instead of Session Advisory Locks**
   - **Why:** Supabase Supavisor transaction pooling does not preserve session-scoped `pg_try_advisory_lock`. An atomic `INSERT ... ON CONFLICT DO UPDATE` lease row with a 15-second heartbeat TTL works identically across Supabase direct/pooled Postgres and local PGlite.

6. **Local `@electric-sql/pglite` Fallback Strictly Scoped to Non-Production**
   - **Why:** Executes real PostgreSQL migrations, `UNIQUE` constraints, and transactions in Vitest without mutating production data, while `loadEnv` strictly forbids PGlite when `NODE_ENV=production`.

7. **Next.js 15 Static Export (`output: 'export'`) Served from Express (`web/out`)**
   - **Why:** Removes running a second Node server process inside Render Free's 512 MB RAM limit and prevents split-origin WS issues.

8. **Self-Hosted `.woff2` Fonts via `next/font/local` + `.dockerignore`**
   - **Why:** Fetching Google Fonts at Docker build time failed inside Render's builder container. Committing `.woff2` font files under `web/src/app/fonts/` keeps `docker build --no-cache .` 100% network-free and reproducible (`53.3s`).

9. **Deterministic Facts First + Strict Summary/Player Attribution Verification for Ask & G2**
   - **Why:** Even with `temperature: 0`, free-tier LLMs can swap player names or invent extra numbers when summarizing JSON. Computing verified match facts deterministically from Postgres first and validating phrased output against `allowedNumbers` + squad names guarantees factual integrity.

10. **Monotonic Sequence Replay & Buffer Race Elimination (`hub.ts`)**
    - **Why:** Registering reconnecting WS sockets into a `replaying` queue prior to querying Postgres, flushing buffered events with `seq > lastReplayedSeq`, and sorting deliveries strictly descending by `seq` on the client guarantees zero missed or duplicated events during reconnect bursts.

## 2026-12-25 — OmniRoute Parallel Router, Light Editorial UI & Production Polish

11. **OmniRoute Parallel Racing, Circuit Breaker, & 4-Pool Quota Budgeting**
    - **Why:** Continuous 3-second delivery (~28,800 balls/day) exceeds free-tier daily limits of any single key.
      - Retired dead `gemma-4-31b-it` (`0/161` in live production telemetry) and duplicate `gemini-flash-lite-latest`.
      - Added `OmniRouter` with EWMA latency + recent success scoring, circuit breaking (`circuit_open` -> exponential backoff -> half-open probe), and parallel racing (`Promise.any`, up to 3 models on Key Moments vs 1 routine Gemma call).
      - Added persistent UTC-day quota pacing (`004_ai_quota_budget.sql` `ai_daily_usage`) across Pool 1 (`gemma-4-26b-a4b-it`), Pool 2 (`gemini-3.5-flash-lite` 400/day, `gemini-3-flash-preview` 16/day), Pool 3 (`groq` models), and Pool 4 (**OpenRouter `:free`** Nemotron models capped at `40/day` shared guard inside 50 free reqs/day — chosen over paid/card-gated alternatives).
      - Kept `gemini-3.1-flash-lite` (`500 RPD`) strictly isolated for Moderation, Ask the Match, and Innings Summary (G2).

12. **Light Editorial Broadcast UI Design Freeze (`#F6F4EF` Warm Ivory + `#101828` Broadcast Hero)**
    - **Why:** Pure dark themes read like generic developer templates at first glance. Switching to a FotMob/ESPNcricinfo-inspired Light Editorial base (`#F6F4EF` page, crisp `#FFFFFF` panels, single high-contrast `#101828` broadcast hero scoreboard, deepened team tones `MAR #0E9594` / `BLZ #D9930D`, restrained coral `#FF5C39` interactive states, zero neon gradients/glows) created clear visual hierarchy across desktop (`1440×900`) and mobile (`390×844`).

13. **Factual Commentary Guardrails, Boot/Periodic Orphan Settlement & Fan-Facing Polish (`1842b7e`, `2a07c54`, `0b69575`)**
    - **Why:** Independent evaluation uncovered 9 production defects across data invariants, state synchronization, AI accuracy, and UI polish:
      - **4-Over Bowler Cap & 20-Over Innings Enforcement:** Balanced look-ahead bowler rotation + `bowlerLegalBalls` tracking (`engine.ts`), DB transaction checks blocking `>120` inn legal balls, `>24` bowler legal balls, or duplicate legal `score_legal_balls` (`ballRepo.ts`), and `activeTickPromise` drain in `runner.ts`.
      - **Atomic `seq`-Synced UI Snapshot & Tab Isolation:** Eliminated stale HTTP scorecard overwrites (`lastSeq < lastSeqRef`), derived `unifiedMatch` / `unifiedScorecard` synchronously from `balls[0]` (`useMatchSocket.ts`), and isolated `Ball-by-Ball` (`BallFeed`), `Scorecard & Charts` (`MatchCharts` + `Scorecard` + `InningsRecapCard`), and `Ask the Match` (`AskPanel`).
      - **Complete AI Recaps & Strike-Accurate Commentary:** Enforced terminal sentence punctuation, dangling-preposition checks, `512` token cap, and `W/R` figure pair checks in `inningsSummary.ts`, plus strike-rotation rules in `commentary.ts`.
      - **Fan-Facing Polish & Real-Match Identity:** Removed `"Fallback"`, provider/model tags/tooltips, formula tooltips, `"Computed Recap"`, and `"shown:"` from UI while keeping full honest telemetry in DB/API/README; added demo venue/toss/date metadata, SVG club crests, subdued header `Sign Up`, state-aware copy, compact 14-ball feed expander, and Ask quick-reference telemetry cards.

14. **Role-Aware Failover Pacing, Bounded Circuit Recovery & Atomic Client Scorecard Sync (`8d77f53`)**
    - **Why:** Post-deploy live inspection caught two production issues: (a) rigid `hourlyCap = 25` on Flash-Lite combined with unthrottled co-racing exhausted hourly slices in the first 4 minutes while Gemma `26B` was healthy, leaving healthy failover pools blocked for ~55 minutes (`0/200` during `900s` Gemma `circuit_open` spikes) despite `154+` remaining daily quota; and (b) updating Hero via WS `'ball'` while `scorecard` awaited async HTTP `getScorecard()` caused a 1-ball lag on Crease/Bowling/Partnership/Scorecard/Charts and brief previous-innings bowler carryover at innings change.
    - **Resolution:** Added `corace` (10-minute hourly slice spread) vs `failover` (accrued `cumulativeAllowed` burst headroom unlock) in `quotaBudget.ts`, capped `OmniRouter` circuit backoff at `90s` (`[10s..90s]`) while isolating phrasing-validation misses from outage circuits, and implemented synchronous client delivery/system reduction (`web/src/lib/liveScorecard.ts`) inside one atomic `useMatchSocket` state (`50/50` tests, live `65/78 = 83.3%` Key Moments).

## 2026-12-26 — IST Evaluator-Hour Pacing & PST Reset Protection (`8ddedf8`)

15. **IST-Weighted Day Pacing & Non-Destructive RPD Exhaustion Recovery (`8ddedf8`)**
    - **Why:** Morning/daytime live telemetry (`26 Dec 07:41 & 14:37 IST`) dropped to `4.5%` overall (`7.8%` Key Moments) due to two defects: (a) a single carryover `429` at `00:xx UTC` (prior to Google AI Studio's `08:00 UTC` Pacific-midnight reset) triggered `tightenDailyLimitOnExhaustion` after `7` attempts, permanently overwriting `gemini-3.5-flash-lite` `spec.dailyLimit` from `400 -> 7` for the entire process lifetime; and (b) flat linear UTC pacing (`minutesElapsed / 1440`) allocated `37.5%` of Groq/OpenRouter budgets to IST sleep hours (`23:00–08:00 IST`) and pegged `attempts === cumulativeAllowed` throughout IST daytime (`0.87–1.67 calls/hr`).
    - **Resolution:** Weighted `computeIstWeightedDayFraction` (`90%` across `02:30–17:30 UTC` / `08:00–23:00 IST`, `5%` pre-waking, `5%` late night), guarded cap calibration behind `attempts >= max(25, 25% of baseDailyLimit)`, aligned `exhaustedUntilMs` with Google's `RETRY_AFTER_MS` / `08:05 UTC` PST reset (vs UTC midnight), and restored `configuredDailyLimits` at UTC rollover. Verified live (`seq 54187..54386`): **`87/200` (`43.5%`) overall**, **`76/79` (`96.2%`) Key Moments**, `1,451 ms` avg latency.

16. **Pre-Submission Evaluator Audit Remediation (`0e9470a`)**
    - **Why:** Independent pre-submission audit flagged first-innings win probability inversion (`56/2` at `7.5 ov` showing fielding team `69–81%`), occasional mid-sentence AI commentary truncation + slow client shimmer clear, stale hero date + initial `"Connecting"` flash, missing caught fielders (`caught b ...`), silent guest Ask chips, internal tech copy (`PostgreSQL`/`WebSocket` + `"official"`), over-break `0-0 (0.0)` bowler preview + active over chart ambiguity, and tall empty Leaderboard/Chat states.
    - **Resolution:** Calibrated first-innings win probability with expected-wicket resource scaling (`computeWinProbability` + `computeClientWinProbability`), enforced complete-sentence commentary validation (`maxOutputTokens: 120`, `length >= 20`, `>= 4` words, dangling ending rejection) + `10s` server orphan sweep + `6s` client shimmer ceiling, computed dynamic IST hero date from `match.updatedAt`, moved `connectWebSocket()` immediately after `getScorecard()`, added deterministic `c <fielder> b <bowler>` / `c & b <bowler>` dismissals, rendered `Last Over · Bowler` on over breaks and `* in progress` markers on active chart overs, wired clickable guest Ask sign-in prompt chips, removed jargon/exaggerated copy, and tightened empty Leaderboard/Chat layouts. Verified live on `https://krikbuzz-live-0dki.onrender.com` across `gate:live`, `gate:ws50`, `51/51` Vitest tests, clean `52.8s` Docker build, and Desktop/Mobile E2E (`0` errors, `0` truncations).
