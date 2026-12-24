import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../../server/src/index.js';

describe('Health, Matches, and Balls HTTP Contract', () => {
  let srv: RunningServer;
  let baseUrl: string;

  beforeAll(async () => {
    srv = await startServer({
      NODE_ENV: 'test',
      PORT: '0',
      DATABASE_URL: undefined,
      DB_DRIVER: 'pglite',
      PGLITE_DATA_DIR: 'memory',
      SIMULATOR_ENABLED: 'false',
      AI_COMMENTARY_PROVIDER: 'disabled',
      LOG_SILENT: 'true',
    });
    baseUrl = `http://127.0.0.1:${srv.port}`;
  });

  afterAll(async () => {
    await srv.shutdown();
  });

  it('GET /api/health and /api/health/ready return ok', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; db: string };
    expect(body.status).toBe('ok');
    expect(body.db).toBe('ok');

    const readyRes = await fetch(`${baseUrl}/api/health/ready`);
    expect(readyRes.status).toBe(200);
  });

  it('GET /api/matches includes always-live demo match', async () => {
    const res = await fetch(`${baseUrl}/api/matches`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { matches: Array<{ id: string; status: string }> };
    expect(body.matches.length).toBeGreaterThanOrEqual(1);
    const demo = body.matches.find((m) => m.id === 'demo');
    expect(demo?.status).toBe('live');
  });

  it('GET /api/matches/:id/balls supports since replay, 400 invalid since, and 404 unknown match', async () => {
    for (let i = 0; i < 5; i++) {
      await srv.simulator.step();
    }

    const allRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`);
    expect(allRes.status).toBe(200);
    const allJson = (await allRes.json()) as {
      balls: Array<{ seq: number }>;
      lastSeq: number;
      hasMore: boolean;
    };
    expect(allJson.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(allJson.lastSeq).toBe(5);
    expect(allJson.hasMore).toBe(false);

    const deltaRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=2`);
    expect(deltaRes.status).toBe(200);
    const deltaJson = (await deltaRes.json()) as { balls: Array<{ seq: number }> };
    expect(deltaJson.balls.map((b) => b.seq)).toEqual([3, 4, 5]);

    const badSince = await fetch(`${baseUrl}/api/matches/demo/balls?since=-1`);
    expect(badSince.status).toBe(400);
    const badJson = (await badSince.json()) as { error: { code: string } };
    expect(badJson.error.code).toBe('INVALID_SINCE');

    const notFound = await fetch(`${baseUrl}/api/matches/nonexistent/balls`);
    expect(notFound.status).toBe(404);
  });

  it('rejects oversized (>16KB) and malformed JSON payloads cleanly', async () => {
    const bigBody = JSON.stringify({ data: 'x'.repeat(20_000) });
    const bigRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bigBody,
    });
    expect(bigRes.status).toBe(413);

    const badJsonRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    expect(badJsonRes.status).toBe(400);
  });
});
