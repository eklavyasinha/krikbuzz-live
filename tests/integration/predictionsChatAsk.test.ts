import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startServer, type RunningServer } from '../../server/src/index.js';

describe('Predictions, Leaderboard, Chat & Ask Integration Contract', () => {
  let srv: RunningServer;
  let baseUrl: string;
  let wsUrl: string;
  let fanAToken: string;
  let fanBToken: string;

  beforeAll(async () => {
    srv = await startServer({
      NODE_ENV: 'test',
      PORT: '0',
      DATABASE_URL: undefined,
      DB_DRIVER: 'pglite',
      PGLITE_DATA_DIR: 'memory',
      SIMULATOR_ENABLED: 'false',
      AI_COMMENTARY_PROVIDER: 'disabled',
      AI_MODERATION_PROVIDER: 'mock',
      AI_ASK_PROVIDER: 'disabled',
      LOG_SILENT: 'true',
    });
    baseUrl = `http://127.0.0.1:${srv.port}`;
    wsUrl = `ws://127.0.0.1:${srv.port}`;

    const s1 = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fana@test.com', password: 'password123', name: 'Fan Alpha' }),
    });
    fanAToken = ((await s1.json()) as { token: string }).token;

    const s2 = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fanb@test.com', password: 'password123', name: 'Fan Beta' }),
    });
    fanBToken = ((await s2.json()) as { token: string }).token;
  });

  afterAll(async () => {
    await srv?.shutdown();
  });

  it('enforces prediction window, locking, uniqueness, over scoring & leaderboard updates', async () => {
    // Before ball 1, open window is innings 1, over 1
    const unauth = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    expect(unauth.status).toBe(401);

    // Skipping ahead to over 2 -> 400
    const skipRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanAToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 2, bucket: '6-10' }),
    });
    expect(skipRes.status).toBe(400);

    // Valid prediction for over 1
    const okRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanAToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    expect(okRes.status).toBe(201);

    // Duplicate prediction -> 409
    const dupRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanAToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    expect(dupRes.status).toBe(409);

    // Connect WS to observe prediction_result & leaderboard on over 1 completion
    const wsEvents: Array<{ type: string; over?: number }> = [];
    const ws = new WebSocket(`${wsUrl}/ws?matchId=demo`);
    await new Promise<void>((resolve) => ws.on('open', () => resolve()));
    ws.on('message', (raw) => {
      wsEvents.push(JSON.parse(raw.toString('utf8')) as { type: string; over?: number });
    });

    // Step first ball of over 1 -> over 1 is now LOCKED
    const firstBall = await srv.simulator.step();
    expect(firstBall?.over).toBe(1);

    // Fan B tries to predict over 1 AFTER first ball -> 409 PREDICTION_LOCKED
    const lateRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanBToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    expect(lateRes.status).toBe(409);
    expect(((await lateRes.json()) as { error: { code: string } }).error.code).toBe(
      'PREDICTION_LOCKED'
    );

    // Complete over 1 (until 6 legal balls bowled)
    while (true) {
      const b = await srv.simulator.step();
      if (!b || b.scoreAfter.legalBalls >= 6) break;
    }

    await new Promise((r) => setTimeout(r, 150));
    ws.close();

    expect(wsEvents.some((e) => e.type === 'prediction_result' && e.over === 1)).toBe(true);
    expect(wsEvents.some((e) => e.type === 'leaderboard')).toBe(true);

    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    expect(lbRes.status).toBe(200);
    const lbJson = (await lbRes.json()) as {
      leaderboard: Array<{ rank: number; name: string; points: number; predictions: number }>;
    };
    expect(lbJson.leaderboard.length).toBe(1);
    expect(lbJson.leaderboard[0]?.name).toBe('Fan Alpha');
    expect(lbJson.leaderboard[0]?.predictions).toBe(1);

    const myPredRes = await fetch(`${baseUrl}/api/matches/demo/predictions/me`, {
      headers: { Authorization: `Bearer ${fanAToken}` },
    });
    expect(myPredRes.status).toBe(200);
    const myPredJson = (await myPredRes.json()) as {
      predictions: Array<{ status: string; points: number }>;
    };
    expect(myPredJson.predictions[0]?.status).toBe('scored');
  });

  it('enforces chat persistence, 422 moderation blocking, WS broadcast & 5/10s rate limit', async () => {
    const wsMessages: Array<{ type: string; message?: { text: string } }> = [];
    const ws = new WebSocket(`${wsUrl}/ws?matchId=demo`);
    await new Promise<void>((resolve) => ws.on('open', () => resolve()));
    ws.on('message', (raw) => {
      wsMessages.push(JSON.parse(raw.toString('utf8')) as { type: string; message?: { text: string } });
    });

    // Empty -> 400
    const emptyRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanAToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '   ' }),
    });
    expect(emptyRes.status).toBe(400);

    // Abusive message from fanB -> 422 and NOT stored or broadcast
    const abuseRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanBToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'fuck you idiot' }),
    });
    expect(abuseRes.status).toBe(422);

    // Send 5 valid messages -> 201
    for (let i = 1; i <= 5; i++) {
      const ok = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${fanAToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: `Cheering ball ${i}!` }),
      });
      expect(ok.status).toBe(201);
    }

    // 6th message within 10s -> 429 + Retry-After
    const rateRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanAToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Message 6 too fast' }),
    });
    expect(rateRes.status).toBe(429);
    expect(rateRes.headers.get('retry-after')).toBeTruthy();

    await new Promise((r) => setTimeout(r, 100));
    ws.close();

    // Verify history returns only the 5 accepted messages (never the 422 abusive one)
    const histRes = await fetch(`${baseUrl}/api/matches/demo/chat`);
    expect(histRes.status).toBe(200);
    const histJson = (await histRes.json()) as { messages: Array<{ text: string }> };
    expect(histJson.messages.map((m) => m.text)).toEqual([
      'Cheering ball 1!',
      'Cheering ball 2!',
      'Cheering ball 3!',
      'Cheering ball 4!',
      'Cheering ball 5!',
    ]);
    expect(wsMessages.filter((e) => e.type === 'chat').length).toBe(5);
  });

  it('answers Ask questions accurately from stored balls and exposes derived scorecard', async () => {
    const scorecardRes = await fetch(`${baseUrl}/api/matches/demo/scorecard`);
    expect(scorecardRes.status).toBe(200);
    const scorecardJson = (await scorecardRes.json()) as {
      match: { score: { runs: number; wickets: number } };
      scorecard: { innings: Array<{ batters: Array<{ name: string; runs: number }> }> };
    };

    const askScore = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanBToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the current score?' }),
    });
    expect(askScore.status).toBe(200);
    const askJson = (await askScore.json()) as { answer: string };
    expect(askJson.answer).toContain(
      `${scorecardJson.match.score.runs}/${scorecardJson.match.score.wickets}`
    );

    const askRefusal = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanBToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who will win tomorrow?' }),
    });
    expect(askRefusal.status).toBe(200);
    expect(((await askRefusal.json()) as { answer: string }).answer).toContain(
      'stored ball-by-ball data'
    );
  });

  it('handles missing chat cursor and identical-timestamp tuple pagination cleanly', async () => {
    const missingCursorRes = await fetch(
      `${baseUrl}/api/matches/demo/chat?before=00000000-0000-4000-8000-000000000000`
    );
    expect(missingCursorRes.status).toBe(200);
    const missingBody = (await missingCursorRes.json()) as {
      messages: unknown[];
    };
    expect(missingBody.messages).toEqual([]);

    // Force all existing chat messages to an identical timestamp to verify (created_at, id) tie-breaking
    await srv.db.query(`UPDATE chat_messages SET created_at = '2026-12-24T12:00:00.000Z'`);

    const p1Res = await fetch(`${baseUrl}/api/matches/demo/chat?limit=2`);
    expect(p1Res.status).toBe(200);
    const p1 = (await p1Res.json()) as {
      messages: Array<{ id: string; text: string }>;
    };
    expect(p1.messages.length).toBe(2);

    const p2Res = await fetch(`${baseUrl}/api/matches/demo/chat?limit=2&before=${p1.messages[0]!.id}`);
    expect(p2Res.status).toBe(200);
    const p2 = (await p2Res.json()) as {
      messages: Array<{ id: string; text: string }>;
    };
    expect(p2.messages.length).toBe(2);

    const p3Res = await fetch(`${baseUrl}/api/matches/demo/chat?limit=2&before=${p2.messages[0]!.id}`);
    expect(p3Res.status).toBe(200);
    const p3 = (await p3Res.json()) as {
      messages: Array<{ id: string; text: string }>;
    };
    expect(p3.messages.length).toBe(1);

    const allIds = [...p1.messages, ...p2.messages, ...p3.messages].map((m) => m.id);
    expect(new Set(allIds).size).toBe(5);
  });

  it('reconcilePendingSettlements scores an already-completed over missed before restart', async () => {
    // Revert Fan Alpha's over 1 prediction back to 'locked-in' as if settlement hook crashed after balls persisted
    await srv.db.query(
      `UPDATE predictions
       SET status = 'locked-in', points = NULL, actual_runs = NULL, scored_at = NULL
       WHERE match_id = 'demo' AND cycle = 1 AND innings = 1 AND over = 1`
    );

    const beforeRes = await fetch(`${baseUrl}/api/matches/demo/predictions/me`, {
      headers: { Authorization: `Bearer ${fanAToken}` },
    });
    const beforeJson = (await beforeRes.json()) as { predictions: Array<{ status: string }> };
    expect(beforeJson.predictions[0]?.status).toBe('locked-in');

    // Re-running initializeFromDb invokes the recovery hook cleanly
    await srv.simulator.initializeFromDb();

    const afterRes = await fetch(`${baseUrl}/api/matches/demo/predictions/me`, {
      headers: { Authorization: `Bearer ${fanAToken}` },
    });
    const afterJson = (await afterRes.json()) as {
      predictions: Array<{ status: string; points: number }>;
    };
    expect(afterJson.predictions[0]?.status).toBe('scored');
    expect(afterJson.predictions[0]?.points).toBeGreaterThanOrEqual(0);
  });
});
