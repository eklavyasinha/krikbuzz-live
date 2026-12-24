import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../../server/src/index.js';

describe('Performance (Zero N+1) & Security Headers', () => {
  let srv: RunningServer;
  let baseUrl: string;
  const tokens: string[] = [];

  beforeAll(async () => {
    srv = await startServer({
      NODE_ENV: 'test',
      PORT: '0',
      DATABASE_URL: undefined,
      DB_DRIVER: 'pglite',
      PGLITE_DATA_DIR: 'memory',
      SIMULATOR_ENABLED: 'false',
      AI_COMMENTARY_PROVIDER: 'disabled',
      AI_MODERATION_PROVIDER: 'disabled',
      AI_ASK_PROVIDER: 'disabled',
      LOG_SILENT: 'true',
    });
    baseUrl = `http://127.0.0.1:${srv.port}`;

    for (let i = 0; i < 12; i++) {
      const signup = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `perfuser${i}@example.com`,
          password: 'password123',
          name: `Fan ${i}`,
        }),
      });
      const json = (await signup.json()) as { token: string };
      tokens.push(json.token);

      await fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${json.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: i % 2 === 0 ? '0-5' : '6-10' }),
      });

      await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${json.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: `<script>alert(${i})</script> Go Mariners!` }),
      });
    }
  });

  afterAll(async () => {
    await srv?.shutdown();
  });

  it('executes constant O(1) SQL queries for leaderboard, chat history, over scoring, and scorecard', async () => {
    let queryCount = 0;
    const origQuery = srv.db.query.bind(srv.db);
    const origTx = srv.db.withTransaction.bind(srv.db);
    srv.db.query = (async (...args: Parameters<typeof origQuery>) => {
      queryCount += 1;
      return origQuery(...args);
    }) as typeof srv.db.query;
    srv.db.withTransaction = (async <T>(fn: Parameters<typeof origTx>[0]): Promise<T> => {
      return origTx(async (tx) => {
        const origTxQuery = tx.query.bind(tx);
        const countedTx = {
          query: async (...args: Parameters<typeof origTxQuery>) => {
            queryCount += 1;
            return origTxQuery(...args);
          },
        };
        return fn(countedTx as typeof tx);
      }) as Promise<T>;
    }) as typeof srv.db.withTransaction;

    try {
      // 1. Leaderboard across 12 users must execute <= 2 queries (exists + aggregate JOIN)
      queryCount = 0;
      const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
      expect(lbRes.status).toBe(200);
      expect(lbRes.headers.get('cache-control')).toBe('no-store');
      expect(queryCount).toBeLessThanOrEqual(2);

      // 2. Chat history across 12 messages must execute <= 2 queries (exists + JOIN)
      queryCount = 0;
      const chatRes = await fetch(`${baseUrl}/api/matches/demo/chat?limit=50`);
      expect(chatRes.status).toBe(200);
      expect(queryCount).toBeLessThanOrEqual(2);

      // 3. Batch over-scoring across 12 users must execute O(1) queries (<= 5 total)
      queryCount = 0;
      const scoreResult = await srv.predictionRepo.scoreOverAtomic({
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: 1,
      });
      expect(scoreResult.results.length).toBe(12);
      expect(queryCount).toBeLessThanOrEqual(5);

      // 4. Scorecard computation runs constant queries regardless of user/ball count
      queryCount = 0;
      const scRes = await fetch(`${baseUrl}/api/matches/demo/scorecard`);
      expect(scRes.status).toBe(200);
      expect(queryCount).toBeLessThanOrEqual(3);
    } finally {
      srv.db.query = origQuery;
      srv.db.withTransaction = origTx;
    }
  });

  it('sets security headers and prevents response caching on live API endpoints', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });
});
