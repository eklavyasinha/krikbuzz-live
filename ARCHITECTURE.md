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
    AIQ["Quota-Aware Async AI Queue"]
  end
  DB["Supabase Free PostgreSQL"]
  Gemini["Gemini API (Gemma 4 / Flash-Lite)"]

  Client <-->|HTTPS / WSS| HTTP
  Client <-->|WSS| WSHub
  Monitor -->|GET /api/health| HTTP
  Sim -->|TX: lock + seq + insert| DB
  Sim -->|Broadcast ball <1s| WSHub
  Sim -->|Async enqueue| AIQ
  AIQ -->|Timeout + retry| Gemini
  AIQ -->|UPDATE commentary| DB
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

Implemented in `server/db/migrations/001_init.sql` and `002_core_features.sql`:

- `matches(id, title, status, cycle, current_innings, team_a, team_b, target, last_seq, score_runs, score_wickets, score_legal_balls, created_at, updated_at)`
- `balls(..., CONSTRAINT uq_balls_match_seq UNIQUE (match_id, seq))`
  - Indexes: `uq_balls_match_seq(match_id, seq)` for monotonic replay; `idx_balls_match_cycle_innings_over(match_id, cycle, innings, over)` for innings reconstruction & over scoring; `idx_balls_match_created_at(match_id, created_at)` for retention pruning.
- `simulator_lock(match_id PRIMARY KEY, holder_id, acquired_at, heartbeat_at)`
  - Lease row with 15-second TTL ensures single-leader ball generation even across rolling deploys or Supavisor connection pooling (unlike session-level advisory locks).
- `users(id, email UNIQUE, password_hash, name, role, created_at)`
- `predictions(id, user_id, match_id, cycle, innings, over, bucket, status, points, actual_runs, created_at, scored_at)` with `UNIQUE (user_id, match_id, cycle, innings, over)` so duplicate submissions fail atomically with HTTP `409`.
- `chat_messages(id, match_id, user_id, text, moderation_source, created_at)` indexed on `(match_id, created_at DESC, id DESC)` for deterministic cursor pagination.
- `innings_summaries(id, match_id, cycle, innings, highlights, summary_source, created_at)` reserved for G2 (not yet activated until M1–M7 pass live).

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
- **Restart recovery:** On boot, `reconstructInningsState` replays persisted `balls` for the active `(cycle, innings)` to rebuild exact score, striker/non-striker, and bowler overs while keeping `seq` monotonic across cycles.

---

## 6. AI Commentary Pipeline & Failure Policy

Implemented in `server/src/services/ai/*`:

- Balls persist and broadcast immediately with `commentary: null`.
- `CommentaryService` enqueues an async task into `QuotaAwareAiQueue`, prioritizing healthy `gemma-4-26b-a4b-it` before `gemma-4-31b-it` (using rolling transient-failure streaks and adaptive cooldowns `[0s, 2.5s, 8s, 20s]`), enforcing RPM spacing (`AI_COMMENTARY_RPM=28`, within each Gemma 4 model's 30 RPM / 16K TPM / 14.4K RPD limit), `12,000 ms` request timeout with `ThinkingLevel.MINIMAL`, single backoff retry (`1,500–2,100 ms` jittered) on transient `503`/`504` spikes, `60s` cooldown on `429`, and dropping stale tasks > 12 balls behind live.
- Compact delivery prompt keeps input tokens ~`63` tokens/call (`~1,800 TPM` at 28 req/min, safely under `16K TPM`). `validateCommentaryOutput` rejects multiline/overlong output or mismatched scores/wickets.
- On timeout, error, validation failure, or missing key, deterministic `buildFallbackCommentary` writes `commentary_source = 'fallback'`. Fallback lines are never labeled AI-generated.
- **Measured benchmarks:**
  - Baseline 600-ball / 30-min (`docs/ai-gate-report.json`, 18:37–19:07 IST): `234/600` AI (**39.0%**), `366/600` fallback (**61.0%**), `2,198 ms` avg AI latency (`gemma-4-26b-a4b-it`: `212` ok / `292` fail; `gemma-4-31b-it`: `22` ok / `368` fail).
  - Post-optimization 200-ball (`docs/ai-gate-report-200.json`, 22:26–22:36 IST): `20/200` AI (**10.0%**), `180/200` fallback (**90.0%**), `1,872 ms` avg AI latency, `62.6` avg input tokens/call (`gemma-4-26b-a4b-it`: `20` ok / `108` fail; `gemma-4-31b-it`: `0` ok / `70` fail during peak evening upstream `503 UNAVAILABLE` / `504 DEADLINE_EXCEEDED` capacity load; only `4` rate limits).
- Chat moderation and Ask phrasing use `gemini-3.1-flash-lite` (15 RPM / 250K TPM / 500 RPD free-tier quota; observed `878 ms` sample latency vs `4,445 ms` on `gemini-3.5-flash-lite`); Ask computes ground-truth stats directly from stored Postgres balls and rejects any LLM rephrasing that introduces ungrounded numbers or swaps squad player names.

---

## 7. What Breaks First at 100,000 Fans (Scaling Analysis)

- **Tested capacity:** Verified locally up to 50 concurrent WebSocket clients (`TEST_RESULTS.md`).
- **Theoretical bottlenecks at 100,000 concurrent fans:**
  1. Single-process `ws` fan-out & socket memory (~50–100 KB/connection ≈ 5–10 GB RAM plus Linux open-file-descriptor limits and single-core JSON broadcast CPU saturation).
  2. Reconnect storm ("thundering herd") hitting PostgreSQL `SELECT ... WHERE seq > since` simultaneously across 100k clients after a drop.
  3. Supabase Free connection pool limits and ~500 MB storage cap.
- **Scale-out path:** Horizontal WebSocket edge nodes coordinated via Redis Pub/Sub (keeping 1 simulator leader), Redis caching of recent ball pages (`last 100 balls`) so reconnect replays serve from memory without hitting Postgres, read replicas for history/Ask queries, and static CDN offloading.
