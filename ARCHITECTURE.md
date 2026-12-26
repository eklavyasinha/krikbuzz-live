# Krikbuzz Live — System Architecture

> **Production Endpoint:** [https://krikbuzz-live-0dki.onrender.com](https://krikbuzz-live-0dki.onrender.com)

---

## 1. Deployment Topology

Krikbuzz Live runs as a **single-container Node.js 22 TypeScript monolith** deployed on Render Free, backed by **Supabase Free PostgreSQL**:

1. **HTTP / REST & Static Frontend Server (Express 4):** Serves compiled REST endpoints (`/api/*`) and pre-rendered Next.js 15 static assets (`web/out` built with `output: 'export'`). Eliminating a separate frontend server fits inside Render Free's 512 MB RAM ceiling and avoids split-origin CORS or cookie/WebSocket drift.
2. **WebSocket Fan-Out Hub (`ws`):** Shares the same Node HTTP server on `/ws?matchId=<id>&since=<seq>`, enabling direct zero-hop in-memory broadcast right after database commit.
3. **Always-Live Simulator (`server/src/simulator/`):** Emits one T20 delivery every 3 seconds under a database leader lease (`simulator_lock`), looping infinitely across cycles without resetting `balls.seq`.
4. **OmniRoute Parallel AI Subsystem (`server/src/services/ai/`):** Asynchronously generates per-ball commentary (and G2 innings summaries) off the hot scoring path and persists durable daily token/request budgets in Postgres.
5. **External Keep-Alive & Cold-Start Mitigation:** UptimeRobot polls `GET /api/health` every 5 minutes to reduce free-tier idle spin-down; graceful `SIGTERM`/`SIGINT` handlers cleanly drain HTTP/WS sockets, release `simulator_lock`, and settle pending AI queue slots on redeploy. *(Render Free remains best-effort without a 24/7 SLA.)*

---

## 2. Database Schema & Indexing (`server/db/migrations/001`–`004`)

Applied in strict numerical order (`001_init.sql` through `004_ai_quota_budget.sql`):

- **`matches`**: Live match header (`id`, `title`, `status` `'live' | 'innings_break' | 'completed'`, `cycle`, `current_innings`, `team_a`, `team_b`, `target`, `last_seq`, `score_runs`, `score_wickets`, `score_legal_balls`).
- **`balls`**: Immutable delivery ledger keyed by `CONSTRAINT uq_balls_match_seq UNIQUE (match_id, seq)`. Stores cricket telemetry (`cycle`, `innings`, `over`, `ball_in_over`, `legal_ball`, `batter`, `non_striker`, `bowler`, `batting_team`, `runs_off_bat`, `extras_type`, `extras_runs`, `total_runs`, `is_wicket`, `wicket_type`, `player_out`, cumulative `score_*`) plus `commentary`, strict `commentary_source` (`'ai' | 'fallback' | NULL`), `commentary_provider`, and `commentary_model`.
  - Indexed by `(match_id, seq)` (unique index), `idx_balls_match_cycle_innings_over (match_id, cycle, innings, over)`, and `idx_balls_match_created_at (match_id, created_at)`.
- **`simulator_lock`**: Lease row `(match_id PK, holder_id, acquired_at, heartbeat_at)` replacing session advisory locks because Supabase's Supavisor transaction-mode connection pooler does not preserve Postgres session locks across pooled connections.
- **`users`**: Fan & Admin accounts (`id`, `email UNIQUE`, `name`, `password_hash`, `role` `'fan' | 'admin'`).
- **`predictions`**: Over run-bucket picks (`'0-5' | '6-10' | '11+'`) enforced by `CONSTRAINT uq_predictions_user_match_cycle_innings_over UNIQUE (user_id, match_id, cycle, innings, over)` and indexed for rapid settlement & leaderboard sorting (`idx_predictions_leaderboard`).
- **`chat_messages`**: Persisted fan messages with `moderation_source` (`'ai' | 'fallback' | 'local'`) and tuple cursor index `idx_chat_messages_match_created (match_id, created_at DESC, id DESC)`.
- **`innings_summaries`**: Idempotent G2 recaps enforced by `CONSTRAINT uq_innings_summaries UNIQUE (match_id, cycle, innings)`, storing 3 verified highlights as `JSONB` with `'ai' | 'fallback'` source labeling.
- **`ai_daily_usage`**: Durable UTC-day quota ledger keyed by `PRIMARY KEY (usage_date, provider, model, purpose)`, tracking `attempts`, `successes`, `rate_limits`, and `transient_errors` across container restarts and deployments.

---

## 3. Monotonic Sequence, Simulator Recovery & Zero-Gap WebSocket Replay

### Simulator Leader Election & Recovery
- At startup (and every tick), the simulator acquires/renews its lease row in `simulator_lock` (`15s` TTL).
- On startup/restart, `reconstructInningsState` rebuilds striker, non-striker, dismissed batters, bowlers, legal ball count, and runs strictly from persisted `balls` in the active `(cycle, innings)`, continuing smoothly at `last_seq + 1` with zero sequence resets across restarts or cycle transitions.
- A boot-time `reconcileStaleNullCommentary` startup pass and 10-second periodic orphan sweep check for any stalled `balls` (`commentary IS NULL` older than 9 seconds, e.g. interrupted mid-deploy) and settle deterministic fallback text so historical feed rows never stay stuck on `"Generating commentary"` (paired with a 6-second client shimmer ceiling in `BallFeed.tsx`).

### Eliminating Replay vs. Live Broadcast Race Conditions
A naive client reconnecting with `?since=100` while live ball `105` occurs mid-query risks either missing `105` or rendering duplicates. `server/src/ws/hub.ts` prevents both:
1. New WS connections enter a **`replaying` buffer set** immediately on handshake, queueing any live broadcast messages emitted during replay.
2. Postgres replays all balls with `seq > since` in pages ordered ascending by `seq`.
3. Before promoting the client to live delivery, the hub flushes only buffered events whose `seq > lastReplayedSeq` and marks `replaying = false`.
4. Clients track `lastSeqRef` (updated synchronously across HTTP seed, REST gap recovery, and WS frames), drop duplicates (`seq <= lastSeqRef`), sort visible timeline items strictly descending by `seq`, and run exponential backoff (`1s–30s` with jitter) + REST catch-up (`/api/matches/demo/balls?since=...`) if offline or idle.
5. Sockets enforce `4404` for unknown matches, `4400` for invalid `since`, 30-second ping/pong heartbeats, and automatic termination if a slow client's `bufferedAmount` exceeds the backpressure limit.

---

## 4. Honest Match Analytics & Win Probability Estimate

Computed deterministically server-side (`server/src/services/matchStats.ts`) and in lockstep on the client (`web/src/lib/liveScorecard.ts`) from actual ball telemetry:
- **Innings 1 & 2 Scorecards & Atomic Client Sync (`server/src/services/matchStats.ts`, `web/src/lib/liveScorecard.ts`, `web/src/hooks/useMatchSocket.ts`):** Striker/non-striker crease detection, runs, balls, boundaries, strike rates, bowler overs/wickets/economy, deterministic caught fielder formatting (`formatDismissalText`: `c <fielder> b <bowler>` or `c & b <bowler>` only when true; clean `run out` formatting), and current partnership. Both WS `'ball'` and `'system'` transitions fold synchronously into one atomic `{ match, scorecard }` snapshot with immediate post-scorecard `connectWebSocket()` initiation and monotonic HTTP `lastSeq` guards so Hero, Crease Batters, Over-Break `Last Over · Bowler` summary, Partnership, Scorecard headers/tables, active `* in progress` Momentum/Manhattan/Worm charts, and Sticky Mini-Scorebar advance in zero-lag lockstep.
- **Win Probability (Estimate):** A deterministic logistic model computed purely from live `runs`, `wickets` lost / wickets in hand, `ballsRemaining`, `target`, `CRR`, and `RRR`. First innings weights `projectedScore` (`projected = totalRuns + currentRunRate * remainingOvers`) using expected-wicket resource scaling (`expectedWicketsInHand = 10 - 6.0 * (legalBalls / 120)`) and stage-weighted sample blending against an `8.35` RPO T20 par baseline (`parTotal = 167`), eliminating early-innings inversion on strong starts (e.g. `56/2` at `7.5 ov` favours the batting team rather than collapsing) while penalizing early collapses (`38/5` at `7.0 ov`). Presented explicitly as `Win Probability (Est.)` in the Hero UI — never fabricated or hardcoded.

---

## 5. OmniRoute Parallel AI Router & Quota Longevity

Ball commentary runs asynchronously in `QuotaAwareAiQueue` (`server/src/services/ai/queue.ts`) backed by `OmniRouter` (`omniRouter.ts`), `QuotaBudgetTracker` (`quotaBudget.ts`), and Postgres `ai_daily_usage`:

```
  Ball Committed & Broadcasted via WS (< 50ms)
         │
         ▼
  Async AI Queue (classifyBallPriority: Key Moment vs Routine)
         │
         ▼
  OmniRouter Select Candidates
   ├─ Key Moments: parallel race up to 3 healthy, quota-eligible models
   └─ Routine Balls: single primary Gemma call (protects scarce Pool 2–4 quotas)
         │
         ▼
  Pool Failover & Racing Candidates:
   ├─ Pool 1 (Bulk): Gemini Gemma (`gemma-4-26b-a4b-it`, ~14k/day budget; `31b` retired)
   ├─ Pool 2 (Flash Key Moments): `gemini-3.5-flash-lite` (400/day), `gemini-3-flash-preview` (16/day)
   ├─ Pool 3 (Groq Key Moments): `qwen/qwen3.8-27b`, `allam-2-7b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b`
   └─ Pool 4 (OpenRouter `:free` Key Moments): shared 40/day guard across `nvidia/nemotron-3.5-lightning:free`,
        `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, `nvidia/nemotron-3.5-super-vl:free`
         │
   First Validated Success Wins (`Promise.any`) ──▶ Persist commentary + real provider/model (`'ai'`) ──▶ WS update
         │ (All candidates failed / exhausted / timed out / failed validator)
         ▼
   Deterministic Template Commentary (`commentary_source: 'fallback'`) ──▶ Persist & WS update
```

### Key Safeguards
- **EWMA Health & Circuit Breaker (`omniRouter.ts`):** Tracks per-model recent success rate and EWMA latency. Upstream API/network/timeout errors transition `healthy` -> `degraded` -> `circuit_open` with tightly bounded exponential backoff (`10s -> 20s -> 40s -> 60s -> 90s` max, avoiding prolonged 15-minute blackouts) and single `half_open` probe recovery, automatically sidelining dead models (such as `gemma-4-31b-it`). Output validation rejections remain excluded from outage streaks so occasional phrasing misses never sideline healthy upstream endpoints.
- **IST-Weighted Day Pacing & PST-Reset Recovery (`quotaBudget.ts`):** Hydrates `ai_daily_usage` on startup and weights scarce Pool 2–4 cumulative allowance toward active evaluator waking hours (`02:30–17:30 UTC` = `08:00–23:00 IST` gets `90%` of daily capacity; `00:00–02:30 UTC` gets `5%`; `17:30–24:00 UTC` gets `5%`). Distinguishes `corace` (10-minute slice spread beside healthy primary) from `failover` (accrued headroom burst unlock whenever primary is unavailable). Guards `spec.dailyLimit` against shrinking after low-volume `429` carryovers (`attempts < max(25, 25% cap)`), uses `exhaustedUntilMs` aligned with `RETRY_AFTER_MS` / Google `08:05 UTC` PST reset vs UTC midnight, and restores configured daily caps cleanly across days.
- **Hard Reserve Model Isolation:** `gemini-3.1-flash-lite` (`500 RPD`) is strictly excluded from ball commentary and reserved exclusively for **Moderation**, **Ask the Match**, and **Innings Summary (G2)**.
- **Strict Output Validator (`commentary.ts` & `inningsSummary.ts`):** Enforces complete-sentence integrity (`maxOutputTokens: 120`, `length >= 20`, `>= 4` words, rejects ellipses `...`/`…` and dangling verbs/prepositions/articles before terminal punctuation) and factual consistency (rejects multi-line output, >200 chars, mismatched score totals, swapped/invalid run descriptions, false wicket terms on non-wickets, premature `"finish/ends innings"` phrasing before 10 wickets or 20 overs, mid-over `"keeps the strike"` contradictions on singles, and bowling-figure pair mismatches `3-4` vs `3/44` in innings summaries).

---

## 6. Moderation & Database-Grounded Ask Architecture

- **Pre-Accept Chat Moderation (`moderation.ts`):** Deterministic local safety filter checks first (exposing explicit abuse/URL spam while exempting cricket idioms like `"chink in armour"`), followed by `gemini-3.1-flash-lite` JSON safety classification (`2.5s` timeout, failing open only as `'fallback'` if LLM unavailable while always blocking hard abuse).
- **Grounded Match Q&A (`ask.ts`):** Computes exact deterministic scorecard facts first (`batters`, `bowlers`, `overs`, `wickets`, `target`, `runRate`), phrases optionally via `gemini-3.1-flash-lite` (`temperature: 0`), and enforces strict post-verification (`verifyPhrasedAnswerAgainstSummary`) rejecting any LLM response introducing unverified numbers or misattributed squad names. Speculative questions (weather, pitch prediction, winner guarantee) are refused cleanly with HTTP `200`.

---

## 7. Scaling Blueprint: Handling 100,000 Concurrent Fans

Single-instance Render Free cleanly handles ~50–500 concurrent WebSocket viewers within 512 MB RAM (proven live at 50 clients with `5–6 ms` fan-out spread on `0e9470a`). Scaling to **100,000 concurrent fans** hits OS file descriptor, Node single-thread event loop serialization (`JSON.stringify` x 100k per 3s tick), and connection memory limits first. Production scale-out architecture:

1. **Decouple Ingestion from Fan-Out:** Keep **1 authoritative Simulator Worker** holding the DB lease lock, writing new balls to primary PostgreSQL, and publishing serialized JSON payloads once per tick to **Redis Pub/Sub** (and an `RPUSH`/`LTRIM` Redis ring buffer of the latest 200 balls).
2. **Stateless WebSocket Edge Tier:** Horizontally autoscale `10–20` WS edge nodes behind a Layer-4/Sticky WebSocket Load Balancer (e.g., `~5,000–10,000` connections per container), pre-serializing each `ball` frame **once** per node rather than per socket.
3. **Cache Reconnect Replays & Hot Scorecard Reads:** Serve `?since=<seq>` reconnect storms directly from the Redis ring buffer + edge-cached scorecard snapshot rather than hitting PostgreSQL (`O(1)` memory read vs `100,000` DB range scans during brief ISP drops).
4. **Read Replicas & Connection Pooling:** Route `/api/matches/:id/ask`, leaderboard queries, and scorecard cold reads to PostgreSQL read replicas behind PgBouncer/Supavisor; partition or batch-prune settled `balls` older than the active retention horizon.
