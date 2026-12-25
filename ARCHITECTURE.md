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
    AIQ["Quota-Aware Async AI Queue + Budget"]
  end
  DB["Supabase Free PostgreSQL (+ ai_daily_usage)"]
  Gemini["Gemini API (Gemma 4 / Flash Overflow / 3.1 Reserve)"]
  Groq["Groq API Failover (Qwen 3.8 / GPT-OSS / Allam)"]

  Client <-->|HTTPS / WSS| HTTP
  Client <-->|WSS| WSHub
  Monitor -->|GET /api/health| HTTP
  Sim -->|TX: lock + seq + insert| DB
  Sim -->|Broadcast ball <1s| WSHub
  Sim -->|Async enqueue| AIQ
  AIQ -->|Pool 1 Primary| Gemini
  AIQ -->|Pool 2 High-Impact| Groq
  AIQ -->|Pool 3 Hourly Overflow| Gemini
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

## 6. AI Commentary Pipeline & Failure Policy

Implemented in `server/src/services/ai/*`:

- Balls persist and broadcast immediately with `commentary: null`.
- `CommentaryService` enqueues async work into `QuotaAwareAiQueue` backed by `QuotaBudgetTracker` (`quotaBudget.ts` + `quotaRepo.ts`) across **3 independent per-provider pools** plus a dedicated reserve:
  1. **Pool 1 (Primary — Gemini Gemma):** `gemma-4-26b-a4b-it`, `gemma-4-31b-it` (`AI_COMMENTARY_RPM=28`, `12,000 ms` timeout, `generateContent` with `ThinkingLevel.MINIMAL`, `allowedPriorities: 'all'`, `pacingMode: 'unpaced'`, adaptive `[0s, 2.5s, 8s, 20s]` cooldowns on transient `502`/`503`/`504`).
  2. **Pool 2 (Automatic High-Impact Failover — Groq, active when `GROQ_API_KEY` is configured):** `qwen/qwen3.8-27b`, `allam-2-7b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b` (`AI_GROQ_RPM=25`, `8,000 ms` timeout, `spreadLoadEvenly: true`, `pacingMode: 'utc_day_cumulative'`, `dailyLimit: 90/model`, `allowedPriorities: 'high_only'`). Detects `429` daily RPD exhaustion headers (`RPD_EXHAUSTED`) and activates up to a 6-hour UTC-midnight cooldown so exhausted free models stop wasting retry latency.
  3. **Pool 3 (Hourly-Paced High-Impact Overflow — Gemini `v1beta` Flash):** `gemini-3.5-flash-lite`, `gemini-flash-lite-latest`, `gemini-3-flash-preview` (`AI_FLASH_COMMENTARY_RPM=12`, `9,000 ms` timeout via `v1beta` `generateContent` `MINIMAL` thinking, `spreadLoadEvenly: true`, `pacingMode: 'utc_day_cumulative'`, `dailyLimit: 60/model`, `hourlyCap: 6/model`, `allowedPriorities: 'high_only'`). `buildCommentaryProviderEntries` and `buildDefaultQuotaSpecs` hard-exclude `AI_MODERATION_MODEL` and `AI_ASK_MODEL` so `gemini-3.1-flash-lite` remains untouched for user-facing Chat Moderation, Ask the Match, and G2 Innings Summaries.
  4. **Last Resort (Deterministic Fallback):** `buildFallbackCommentary` writes `commentary_source = 'fallback'`, `commentary_provider = 'fallback'`, `commentary_model = null`. Fallback lines are never labeled AI-generated.
- Every persisted ball & WebSocket `commentary` message records honest `commentarySource: 'ai' | 'fallback'` plus `commentaryProvider` and `commentaryModel`; `GET /api/health` exposes `aiQuota.recentWindow` (rolling 100-ball window) and per-model UTC-day `budget` counters.
- **Measured benchmarks & live windows:**
  - Baseline 600-ball / 30-min (`docs/ai-gate-report.json`): `234/600` AI (**39.0%**), `2,198 ms` avg AI latency.
  - Post-optimization 200-ball Gemini-only (`docs/ai-gate-report-200.json`): `20/200` AI (**10.0%**), `62.6` avg input tokens/call.
  - Dual-provider 200-ball Gemini + Groq benchmark (`docs/ai-gate-report-groq-200.json`): `199/200` AI (**99.5%**), `439 ms` avg latency (`groq: 175`, `gemini: 24`).
  - Live Render post-PR #6 (`6a0c3af`) window `1` (`#20939..#21026`, `88` settled): **`26/88` AI (`29.5%` overall)** and **`21/30` Key Moments AI (`70.0%`)**, evenly balanced across all 3 Flash overflow models (`6/6/6`), `gemma-4-26b-a4b-it` (`7`), and `openai/gpt-oss-20b` (`1`); subsequent steady-state window (`#21293..#21389`, `97` settled): **`23/97` AI (`23.7%`)** from `gemma-4-26b-a4b-it`.
- Chat moderation and Ask phrasing use `gemini-3.1-flash-lite` (15 RPM / 250K TPM / 500 RPD free-tier quota; observed `878 ms` sample latency vs `4,445 ms` on `gemini-3.5-flash-lite`); Ask computes ground-truth stats directly from stored Postgres balls and rejects any LLM rephrasing that introduces ungrounded numbers or swaps squad player names.
- **P4 G2 — AI Innings Summary (`inningsSummary.ts`, `summaryRepo.ts`):** When innings 1 or 2 finishes (or on innings-break boot recovery), deterministic facts compute exact Top Scorer, Best Bowler (wickets, then fewer runs, then economy), and Turning-Point Over (`runs + 12 * wickets`), optionally phrased into JSON `{ summary, highlights[3] }` by `gemini-3.1-flash-lite` / Groq failover and strictly validated with `verifyPhrasedAnswerAgainstSummary`. Persisted idempotently via `ON CONFLICT (match_id, cycle, innings) DO NOTHING`, broadcast as `innings_summary`, and hydrated on `/api/matches/:id/scorecard`. Fallback uses exact deterministic copy with `source: 'fallback'`.

---

## 7. Frontend Design System (Minimal Dark Broadcast Desk — Frozen)

- **Tokens:** Void/canvas `#0A0A0B`, primary surface `#111113`, secondary/elevated surfaces `#17171A` / `#202024`, primary interactive ink/chrome `#FAFAFA` (pure white active tabs/controls — zero neon lime UI chrome), `1px` hairlines `rgba(255, 255, 255, 0.08)`, alert crimson `#EF4444` (wickets/errors only), and team identity accents `MAR` teal `#36B6A0` / `BLZ` gold `#E8B84E` strictly scoped to thin team crest left/right borders, outcome dots (`4` = teal, `6` = gold), chart series, and the Win Probability bar. Zero radial glows, zero colored box shadows, zero glassmorphism.
- **Typography:** Self-hosted `.woff2` `Barlow Condensed` (`60–108px` desktop centered display score & uppercase small-caps section headers), `Inter` (UI body), and `JetBrains Mono` (tabular telemetry counters & quiet `AI · Gemma/Groq/Flash` or `Fallback` tags) loaded via `next/font/local` for 100% network-free Docker builds.
- **Components & Motion:** FotMob/CREX-inspired Hero with centered condensed score flanked by `MAR`/`BLZ` thin-accent crests, lower-third Chase/Innings strip, Win Probability estimate track, borderless 2-column Crease battle rows (initials avatars with thin team rings, partnership/last-wicket, SR/Economy), Last-10-Overs Momentum strip + Manhattan & Worm SVGs, hairline editorial Ball-by-Ball Timeline, Over Challenge tiles, Top-3 Podium Leaderboard, initials-avatar moderated Fan Chat, Ask the Match with Web Speech API **Voice Ask** toggle (`AskPanel.tsx`), sticky mini-scorebar on scroll, and responsive `390×844` mobile 5-tab bottom bar (`prefers-reduced-motion` honored cleanly).
- **PWA Offline Scorecard (Verified Live in Headless Chrome):** `web/public/manifest.webmanifest` and `web/public/sw.js` (`Cache-Control: no-cache`, network-first HTML navigation, **explicit bypass for `/api/*` and `/ws*`**), paired with `localStorage` scorecard/summary snapshots (`krikbuzz_offline_snapshot_<matchId>`) rendered offline behind an explicit cached-snapshot warning banner and auto-resynced on browser `'online'`.

---

## 8. What Breaks First at 100,000 Fans (Scaling Analysis)

- **Tested capacity:** Verified on live Render up to 50 concurrent WebSocket clients (`gate:ws50` on PR #6 `6a0c3af`: `67ms` max fan-out spread, `454ms` max created-to-receive) and continuously across a 2-hour live soak (`2,341` balls, `0` gaps/dupes, `691/691` health OK).
- **G1 Redis Status:** Intentionally omitted on single-instance Render Free deployment (no external Redis provisioned) to avoid adding an unnecessary failure surface; horizontal scale-out architecture is documented below.
- **Theoretical bottlenecks at 100,000 concurrent fans:**
  1. Single-process `ws` fan-out & socket memory (~50–100 KB/connection ≈ 5–10 GB RAM plus Linux open-file-descriptor limits and single-core JSON broadcast CPU saturation).
  2. Reconnect storm ("thundering herd") hitting PostgreSQL `SELECT ... WHERE seq > since` simultaneously across 100k clients after a drop.
  3. Supabase Free connection pool limits and ~500 MB storage cap.
- **Scale-out path:** Horizontal WebSocket edge nodes coordinated via Redis Pub/Sub (keeping 1 simulator leader), Redis caching of recent ball pages (`last 100 balls`) so reconnect replays serve from memory without hitting Postgres, read replicas for history/Ask queries, and static CDN offloading.
