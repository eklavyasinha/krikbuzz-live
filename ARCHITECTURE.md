# Krikbuzz Live — Architecture

> This document describes the **actual implemented system** at the current build phase and planned extensions marked explicitly. No unverified claims are made.

---

## 1. Primary Stack Justification

Using one TypeScript monolith across Express, `ws`, and PostgreSQL eliminates cross-service network hops and CORS/cookie split-origin fragility while letting the simulator persist a delivery inside a Postgres transaction and fan it out to 50+ WebSocket sockets in the same process well under the 1-second budget. Choosing explicit parameterized `pg` queries and numbered SQL migrations over a heavy ORM keeps memory footprint low for free-tier hosting, avoids hidden N+1 queries, and keeps every SQL statement, lock, and index inspectable line-by-line during the walkthrough.

---

## 2. System Topology

```mermaid
flowchart LR
  Client["Browser / Mobile Clients"]
  Monitor["External /api/health Monitor"]
  subgraph RenderFree["Single Docker Process (Render Free)"]
    HTTP["Express REST API + Static UI"]
    WSHub["ws Hub (/ws?matchId&since)"]
    Sim["Drift-Corrected 3s Simulator"]
    AIQ["OmniRoute Parallel Router + Quota Budget"]
  end
  DB["Supabase Free PostgreSQL (+ ai_daily_usage)"]
  Gemini["Gemini API (Gemma 26B / Flash Pool / 3.1 Reserve)"]
  Groq["Groq API (Qwen 3.8 / GPT-OSS / Allam)"]
  OpenRouter["OpenRouter API (:free Nemotron Reserve)"]

  Client <-->|HTTPS / WSS| HTTP
  Client <-->|WSS| WSHub
  Monitor -->|GET /api/health| HTTP
  Sim -->|TX: lock + seq + insert| DB
  Sim -->|Broadcast ball <1s| WSHub
  Sim -->|Async enqueue| AIQ
  AIQ -->|Parallel Race: Gemma 26B / Flash| Gemini
  AIQ -->|Parallel Race: High-Impact Pool| Groq
  AIQ -->|Parallel Race: High-Impact Reserve| OpenRouter
  AIQ -->|UPDATE commentary + provider| DB
  AIQ -->|Broadcast commentary| WSHub
  HTTP -->|Parameterized SQL| DB
  WSHub -->|Replay since=seq| DB
```

### Hosting & Keep-Alive Topology (§25.1)

- **Host:** Render Free Docker web service (single process serving API, WebSockets, simulator, and static frontend).
- **Database:** Supabase Free PostgreSQL (`DATABASE_URL`). Render Free Postgres is intentionally avoided because its 30-day expiration falls before 31 January 2027.
- **Sleep mitigation:** Render Free suspends idle services after ~15 minutes without inbound HTTP traffic. An external pinger (UptimeRobot every 5–10 minutes on `GET /api/health`) reduces idle sleep risk, **but does not guarantee 24/7 uptime**. Any restart triggers automatic simulator recovery from PostgreSQL and WebSocket client `since` replay.

---

## 3. Database Schema & Indexes

Implemented in `server/db/migrations/001_init.sql`, `002_core_features.sql`, `003_commentary_provider.sql`, and `004_ai_quota_budget.sql`:

- `matches(id, title, status, cycle, current_innings, team_a, team_b, target, last_seq, score_runs, score_wickets, score_legal_balls, created_at, updated_at)`
- `balls(..., commentary, commentary_source, commentary_provider, commentary_model, CONSTRAINT uq_balls_match_seq UNIQUE (match_id, seq))`
  - Indexes: `uq_balls_match_seq(match_id, seq)` for monotonic replay; `idx_balls_match_cycle_innings_over(match_id, cycle, innings, over)` for innings reconstruction & over scoring; `idx_balls_match_created_at(match_id, created_at)` for retention pruning.
- `simulator_lock(match_id PRIMARY KEY, holder_id, acquired_at, heartbeat_at)`
  - Lease row with 15-second TTL ensures single-leader ball generation even across rolling deploys or Supavisor connection pooling (unlike session-level advisory locks).
- `users(id, email UNIQUE, password_hash, name, role, created_at)`
- `predictions(id, user_id, match_id, cycle, innings, over, bucket, status, points, actual_runs, created_at, scored_at)` with `UNIQUE (user_id, match_id, cycle, innings, over)` so duplicate submissions fail atomically with HTTP `409`.
- `chat_messages(id, match_id, user_id, text, moderation_source, created_at)` indexed on `(match_id, created_at DESC, id DESC)` for deterministic cursor pagination.
- `innings_summaries(id, match_id, cycle, innings, summary, highlights, source, created_at)` (G2: idempotent per-innings recap with 3 grounded highlights)
- `ai_daily_usage(usage_date, provider, model, purpose, attempts, successes, rate_limits, transient_errors, updated_at)` (`PRIMARY KEY (usage_date, provider, model, purpose)`): Durable UTC-day quota counter table hydrated on startup so process restarts/redeploys retain daily model budgets.

Sequence allocation happens inside `BallRepository.appendBallAtomic` via `SELECT last_seq FROM matches WHERE id = $1 FOR UPDATE`, inserting `seq = last_seq + 1`, and updating `matches` in the same transaction before any WebSocket broadcast occurs.

---

## 4. WebSocket Connection Lifecycle & Replay/Live Race Prevention

Endpoint: `/ws?matchId=<id>&since=<seq>` (`server/src/ws/hub.ts`)

1. Validate `matchId` and `since` (`4404` on unknown match, `4400` on invalid `since`).
2. Register the `ClientSession` into `clientsByMatch` in `state = 'replaying'` **before** querying PostgreSQL.
3. Any live `ball` or event broadcast while DB replay runs is pushed into `session.liveBuffer`.
4. If `since` is omitted, emit `{ type: 'system', event: 'snapshot', score, lastSeq }` and set `lastSentSeq = match.lastSeq`. If `since` is provided, page `getBallsSince(matchId, cursor, 500)` ascending until caught up.
5. Synchronously drain `session.liveBuffer` sorted by `seq`, discarding any `seq <= session.lastSentSeq`, then flip `session.state = 'live'`.
6. **Heartbeat & Backpressure:** Server pings every 30s and drops clients missing 2 consecutive pongs; clients exceeding 1 MB `bufferedAmount` are terminated so one slow socket never blocks `< 1s` fan-out to healthy clients.

---

## 5. Simulator Design & Probability Model

Implemented in `server/src/simulator/engine.ts` and `runner.ts`:

- **Format:** T20 (20 overs/innings, 10 wickets, 2 fictional squads of 11 players).
- **Outcomes:** ~3.0% wide (+1 run, non-legal), ~1.5% no-ball (+1 run, non-legal), ~95.5% legal balls weighted as dot (33%), 1 (34%), 2 (8%), 3 (1%), 4 (13%), 6 (6%), wicket (5%).
- **Simplifications (explicit):** Free-hit after no-ball, byes, leg-byes, and non-striker run-outs are omitted to keep rules unambiguous and clean; bowler consecutive-over rule is strictly enforced while the 4-over max relaxes only as a stall-prevention fallback.
- **Restart recovery:** On boot, `reconstructInningsState` replays persisted `balls` for the active `(cycle, innings)` to rebuild exact score, striker/non-striker, bowler overs, active partnership runs/balls (`currentPartnership`), and last wicket summary (`lastWicket`) while keeping `seq` monotonic across cycles.

### Honest Win Probability Model (`computeWinProbability`, labeled Est.)

Computed deterministically in `server/src/services/matchStats.ts` strictly from persisted match/ball telemetry (zero fabricated probabilities):

- **Completed match:** Returns `100` / `0` for winner (`50` / `50` on tie).
- **1st Innings (or Innings Break):** Projects innings total against a 20-over T20 par benchmark (`165` runs / `8.25` RPO), weighted by remaining overs and wickets in hand (`wicketFactor = 0.55 + 0.045 * wicketsInHand`, `blendedRpo = 0.6 * CRR + 0.4 * 8.25`), then maps `(projectedTotal - 165) / 22` through a logistic sigmoid clamped to `[4, 96]`.
- **2nd Innings Chase:** Computes expected remaining scoring capacity from T20 ball/wicket resources (`expectedRemRuns = 165 * (ballsLeft / 120)^0.78 * (wicketsInHand / 10)^0.42`), normalized spread `sd = max(10, 26 * sqrt(ballsLeft / 120))`, and Bayesian-smoothed rate gap `((score.runs + 16.5) * 6 / (legalBalls + 12) - RRR) * 0.08`, mapped via logistic sigmoid `1 / (1 + exp(-z))` clamped to `[4, 96]`.

---

## 6. AI Commentary Pipeline: OmniRoute Parallel Router & Failure Policy

Implemented in `server/src/services/ai/*` (`omniRouter.ts`, `queue.ts`, `provider.ts`, `quotaBudget.ts`, `commentary.ts`):

- Balls persist and broadcast immediately with `commentary: null`.
- **OmniRoute Health Scoring & Circuit Breaker (`omniRouter.ts`):**
  - Tracks per-model `recentOutcomes` (last 20 calls, Bayesian prior `(sum + 1.5) / (n + 2)`), `ewmaLatencyMs` (`0.7 * prev + 0.3 * latency`), `consecutiveFailures`, and remaining daily budget.
  - **Composite score:** `successRate * 1.2 + poolOrderBias + remainingDailyFraction * 0.25 + spreadBonus - latencyPenalty - failurePenalty`.
  - **State Machine (`healthy` -> `degraded` -> `circuit_open` -> `half_open` -> `exhausted`):**
    - Transient errors (`502`/`503`/`504`/timeout/invalid text) step micro-cooldowns (`0s`, `3s`, `10s`) while `consecutiveFailures < 3` (`degraded`).
    - At `consecutiveFailures >= 3`, the model flips to `circuit_open` with exponential backoff (`[15s, 45s, 2m, 5m, 15m]`) so repeatedly dead endpoints (e.g. legacy `gemma-4-31b-it` at `0/161`) cannot waste attempts.
    - When `cooldownUntil <= now`, **a single guarded `half_open` probe** (`probeInFlight`) tests recovery without stampeding; success restores `healthy`, failure doubles backoff.
    - HTTP `429` parses Google `QuotaFailure` / `RetryInfo` (`PerMinute` sets exact `retryAfterMs`, `PerDay` / Groq or OpenRouter `RPD_EXHAUSTED` headers flip to `exhausted` until UTC midnight and self-calibrate `dailyLimit`).
- **4-Pool Failover Order & UTC Pacing:**
  1. **Pool 1 (Gemini Gemma 26B):** `gemma-4-26b-a4b-it` (`AI_COMMENTARY_RPM=28`, `10s` timeout, `ThinkingLevel.MINIMAL`, `dailyLimit: 14,000`, `pacingMode: 'unpaced'`, `allowedPriorities: 'all'`). `gemma-4-31b-it` is permanently removed from commentary traffic.
  2. **Pool 2 (Gemini Flash — Key Moments Reserve):** `gemini-3.5-flash-lite` (`15 RPM` measured, `400/day` = `80%` of `500` RPD AI Studio Flash-Lite tier) + `gemini-3-flash-preview` (`5 RPM` measured, **`20` RPD confirmed via `isPerDay` `429`** -> budgeted `16/day` = `80%` with automatic `PerDay` self-calibration). `gemini-flash-lite-latest` is omitted after runtime verification showed it shares `gemini-3.5-flash-lite`'s `15 RPM` quota bucket. `gemini-3.1-flash-lite` (`15 RPM / 250K TPM / 500 RPD`) is hard-excluded so Moderation, Ask & G2 never lose capacity.
  3. **Pool 3 (Groq — Key Moments Reserve, active when `GROQ_API_KEY` set):** `qwen/qwen3.8-27b`, `allam-2-7b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b` (`80/day/model` = `80%` of `100` RPD free tier, `utc_day_cumulative`, `allowedPriorities: 'high_only'`).
  4. **Pool 4 (OpenRouter `:free` — Surgical Key-Moment Reserve, active automatically when `OPENROUTER_API_KEY` set):** `nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, `nvidia/nemotron-3.5-super-vl:free` (`https://openrouter.ai/api/v1/chat/completions`, `reasoning: { enabled: false }`). Audited directly via `GET /api/v1/auth/key`: free-tier OpenRouter enforces an **account-wide `50 RPD` (`20 RPM`) cap shared across all `:free` models**, so OpenRouter cannot supply high-volume coverage (`50/day` vs `28,800` balls/day). `QuotaBudgetTracker` enforces an account-wide `sharedProviderDailyCap` (default `40/day`, `<= 3/hr`, synced from `/api/v1/auth/key` on boot) and restricts OpenRouter strictly to `high_only` Key Moments alongside the Flash pool budget increase (`400/day`).
  5. **Last Resort (Deterministic Fallback):** `buildFallbackCommentary` writes `commentary_source = 'fallback'`, `commentary_provider = 'fallback'`, `commentary_model = null`.
- **Parallel Racing (`raceCandidates` in `queue.ts`):**
  - **Key Moments (`classifyBallPriority`):** Select up to **3** healthy models across **distinct provider pools** (skipping pools whose RPM slot queue exceeds `3.5s`) and fire all requests concurrently with per-call `AbortController` signals.
  - **Routine Deliveries (`normal`):** Race **2** distinct healthy models only when a secondary routine-surplus pool has `< 50%` hourly budget used & `< 75%` daily cap used; drops cleanly to a **single call** (`gemma-4-26b-a4b-it`) so scarce Flash (`400/day`), Groq (`80/model`), and OpenRouter (`40/day` shared) quotas never burn on routine deliveries.
  - First valid grounded completion wins (`validateCommentaryOutput`), immediately aborts slower/failing siblings without penalizing aborted models, records exact winner `provider`/`model`, and invokes `persistAndBroadcast` strictly once per ball.
- **Observability:** `GET /api/health` exposes `aiQuota.recentWindow` (up to `200` recent settled balls with `overall` + `keyMoments` `aiPct` & `avgAiLatencyMs`), `aiQuota.racing` (`racedBalls`, `parallelCallsDispatched`, `avgWinnerLatencyMs`), and per-model OmniRoute state (`healthy | degraded | circuit_open | half_open | exhausted`, `recentSuccessRate`, `ewmaLatencyMs`, `remainingDaily`).
- **P4 G2 — AI Innings Summary (`inningsSummary.ts`, `summaryRepo.ts`):** Deterministic facts (Top Scorer, Best Bowler, Turning-Point Over) anchored before optional LLM phrasing across Gemini Flash-Lite -> Groq -> OpenRouter `:free` targets, validated with exact count (`3`) and decimal/player attribution checks.

---

## 7. Frontend Design System (Light Editorial Broadcast — v2 Final)

- **Tokens (`web/src/app/globals.css`):** Warm ivory base `#F6F4EF`, crisp panel surface `#FFFFFF`, raised surface `#FBFAF7`, hairlines `#E6E1D8` / `#EAECF0`, deep ink hero `#101828` (`#0B1220` lower-third strip — the single dark broadcast block on the light page), Team `MAR` teal `#0E9594` (chips/bars/#0B6E6D text), Team `BLZ` gold `#D9930D` (chips/bars/#9A6500 text), Signature Broadcast Coral `#FF5C39` (buttons, `INN LIVE` pill, active underline/dock bar), Wicket Crimson `#D92D20`, Extra Amber `#DC6803`, Dot/Single `#D0D5DD`/`#EAECF0`, Success `#039855`, and muted labels `#667085` (light) / `#98A2B3` (dark hero). Zero neon glows, zero purple-blue gradients, WCAG AA verified across every fill/text pair.
- **Typography:** Self-hosted `.woff2` `Barlow Condensed` (`60–104px` centered hero score), `Inter` (editorial UI), and `JetBrains Mono` (tabular counters) via `next/font/local`.
- **Components & Motion:** Dark `#101828` Broadcast Scoreboard + Lower-Third above white Win Probability bar, Crease Batters/Bowler cards, circular `Recent 12 Balls` (`100%` unclipped at `390px`), Last-10-Overs Momentum strip + white-grid Manhattan & Worm SVG charts, CREX/Cricbuzz coral-underlined tabs, Over Challenge coral-tinted lock state, Podium Leaderboard, PWA Offline Scorecard + Voice Ask, and `prefers-reduced-motion`-guarded compositor animations (`score-pop` `220ms`, `wicket-flash` `600ms`, `feed-enter` `180ms`, `bar-rise` `280ms`, `worm-draw` `420ms`).

---

## 8. What Breaks First at 100,000 Fans (Scaling Analysis)

- **Tested capacity:** Verified on live Render up to 50 concurrent WebSocket clients (`gate:ws50` on PR #6 `6a0c3af`: `67ms` max fan-out spread, `454ms` max created-to-receive) and continuously across a 2-hour live soak (`2,341` balls, `0` gaps/dupes, `691/691` health OK).
- **G1 Redis Status:** Intentionally omitted on single-instance Render Free deployment (no external Redis provisioned) to avoid adding an unnecessary failure surface; horizontal scale-out architecture is documented below.
- **Theoretical bottlenecks at 100,000 concurrent fans:**
  1. Single-process `ws` fan-out & socket memory (~50–100 KB/connection ≈ 5–10 GB RAM plus Linux open-file-descriptor limits and single-core JSON broadcast CPU saturation).
  2. Reconnect storm ("thundering herd") hitting PostgreSQL `SELECT ... WHERE seq > since` simultaneously across 100k clients after a drop.
  3. Supabase Free connection pool limits and ~500 MB storage cap.
- **Scale-out path:** Horizontal WebSocket edge nodes coordinated via Redis Pub/Sub (keeping 1 simulator leader), Redis caching of recent ball pages (`last 100 balls`) so reconnect replays serve from memory without hitting Postgres, read replicas for history/Ask queries, and static CDN offloading.
