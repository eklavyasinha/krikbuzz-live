import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startServer, type RunningServer } from '../../server/src/index.js';

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS close timeout')), 5000);
    ws.on('close', (code, reason) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString('utf8') });
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('WebSocket Hub: Protocol, Replay Race & 50-Client Fan-out', () => {
  let srv: RunningServer;
  let wsUrl: string;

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
    wsUrl = `ws://127.0.0.1:${srv.port}`;
  });

  afterAll(async () => {
    await srv.shutdown();
  });

  it('closes with 4404 for unknown match and 4400 for invalid since', async () => {
    const wsUnknown = new WebSocket(`${wsUrl}/ws?matchId=nope`);
    const closedUnknown = await waitForClose(wsUnknown);
    expect(closedUnknown.code).toBe(4404);

    const wsBadSince = new WebSocket(`${wsUrl}/ws?matchId=demo&since=abc`);
    const closedBadSince = await waitForClose(wsBadSince);
    expect(closedBadSince.code).toBe(4400);
  });

  it('replays missed balls and handles concurrent live balls during replay without gaps or dupes', async () => {
    // Seed 10 initial balls
    for (let i = 0; i < 10; i++) {
      await srv.simulator.step();
    }

    // Connect with since=3 while concurrently stepping balls 11..14 during DB replay
    const received: number[] = [];
    const ws = new WebSocket(`${wsUrl}/ws?matchId=demo&since=3`);

    const allDelivered = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Only received: ${received.join(',')}`)), 8000);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as { type: string; seq?: number };
        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          received.push(msg.seq);
          if (received.length >= 11) {
            clearTimeout(timer);
            resolve();
          }
        }
      });
      ws.on('error', reject);
    });

    // Sequentially step 4 new balls concurrently while WS connects and replays 4..10
    for (let i = 0; i < 4; i++) {
      const b = await srv.simulator.step();
      expect(b).not.toBeNull();
    }

    await allDelivered;
    ws.close();

    expect(received).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  });

  it('fans out every ball to 50 simultaneous clients within 1 second', async () => {
    const clientCount = 50;
    const sockets: WebSocket[] = [];
    const seqTimesByClient = Array.from({ length: clientCount }, () => new Map<number, number>());

    await Promise.all(
      Array.from({ length: clientCount }, (_, idx) => {
        return new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(`${wsUrl}/ws?matchId=demo`);
          sockets.push(ws);
          ws.on('open', () => resolve());
          ws.on('error', reject);
          ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString('utf8')) as { type: string; seq?: number };
            if (msg.type === 'ball' && typeof msg.seq === 'number') {
              seqTimesByClient[idx]!.set(msg.seq, Date.now());
            }
          });
        });
      })
    );

    const ball = await srv.simulator.step();
    expect(ball).not.toBeNull();
    const targetSeq = ball!.seq;

    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const count = seqTimesByClient.filter((m) => m.has(targetSeq)).length;
      if (count === clientCount) break;
      await new Promise((r) => setTimeout(r, 20));
    }

    const arrivalTimes = seqTimesByClient
      .map((m) => m.get(targetSeq))
      .filter((t): t is number => typeof t === 'number');

    for (const ws of sockets) {
      ws.close();
    }

    expect(arrivalTimes.length).toBe(clientCount);
    const spreadMs = Math.max(...arrivalTimes) - Math.min(...arrivalTimes);
    expect(spreadMs).toBeLessThan(1000);
  });
});
