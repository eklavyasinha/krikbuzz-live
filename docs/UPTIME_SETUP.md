# External Uptime Monitor Setup (Render Free Keep-Alive Mitigation)

Render Free spins down services after ~15 minutes without inbound HTTP traffic and grants ~750 free instance hours/month (sufficient for one service running continuously). An external HTTP pinger reduces accidental sleep during evaluation, **but does not guarantee 24/7 uptime** (pinger outages, Render restarts, or quota limits can still cause restarts).

## Mitigation Stack

1. **External HTTP Monitor (UptimeRobot Free):**
   - Monitor Type: `HTTP(s)`
   - Friendly Name: `Krikbuzz Live Health`
   - URL: `https://<your-render-service>.onrender.com/api/health`
   - Monitoring Interval: `Every 5 minutes` (or `10 minutes`, safely below Render's ~15-minute idle timeout)
   - Expected Status: `200` with keyword `"status":"ok"`
2. **Database Activity (Supabase Free):**
   - Supabase Free pauses inactive projects after ~7 days; the 3-second simulator writes + `/api/health` `SELECT 1` probes keep database activity continuous.
3. **Simulator & Client Recovery:**
   - On any restart or wake, `MatchSimulatorRunner.initializeFromDb()` replays the active `(cycle, innings)` rows from PostgreSQL and continues `seq` monotonically without gaps or duplicates.
   - Browser WebSocket clients reconnect with exponential backoff + jitter (`1s`–`30s`) passing `?matchId=demo&since=<lastProcessedSeq>`.
