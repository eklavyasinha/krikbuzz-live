import { writeFile } from 'node:fs/promises';
import WebSocket from 'ws';

interface SoakConfig {
  httpBaseUrl: string;
  wsBaseUrl: string;
  durationMs: number;
  reconnectEveryMs: number;
  outputFile?: string;
}

function parseConfig(): SoakConfig {
  const args = process.argv.slice(2);
  const getFlag = (name: string, fallback: string) => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? args[idx + 1]! : fallback;
  };
  const httpBaseUrl = getFlag('--http', process.env.TARGET_HTTP_URL ?? 'http://localhost:4000');
  const wsDefault = httpBaseUrl.replace(/^http/, 'ws');
  const outIdx = args.indexOf('--out');
  return {
    httpBaseUrl,
    wsBaseUrl: getFlag('--ws', process.env.TARGET_WS_URL ?? wsDefault),
    durationMs: Number(getFlag('--duration-ms', String(2 * 60 * 60 * 1000))),
    reconnectEveryMs: Number(getFlag('--reconnect-every-ms', String(15 * 60 * 1000))),
    outputFile: outIdx >= 0 ? args[outIdx + 1] : undefined,
  };
}

async function main() {
  const cfg = parseConfig();
  const startedAt = Date.now();
  const endAt = startedAt + cfg.durationMs;

  let lastSeq = 0;
  let totalBallsReceived = 0;
  let duplicateSeqs = 0;
  let missingSeqGaps = 0;
  let healthChecks = 0;
  let healthFailures = 0;
  let reconnectCycles = 0;
  let lastBallAt = Date.now();
  let maxGapBetweenBallsMs = 0;
  const seenSeqs = new Set<number>();

  const socketHolder: { ws: WebSocket | null } = { ws: null };
  let closedIntentionally = false;

  const connectWs = (since?: number) => {
    return new Promise<void>((resolve, reject) => {
      const qs = since !== undefined ? `matchId=demo&since=${since}` : 'matchId=demo';
      const ws = new WebSocket(`${cfg.wsBaseUrl}/ws?${qs}`);
      socketHolder.ws = ws;
      const timer = setTimeout(() => reject(new Error('WS connect timeout')), 15_000);

      ws.on('open', () => {
        clearTimeout(timer);
        resolve();
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        if (!closedIntentionally) {
          console.error(JSON.stringify({ event: 'ws_error', err: err.message }));
        }
      });

      ws.on('message', (raw) => {
        const now = Date.now();
        let msg: { type?: string; seq?: number; event?: string; lastSeq?: number };
        try {
          msg = JSON.parse(raw.toString('utf8')) as {
            type?: string;
            seq?: number;
            event?: string;
            lastSeq?: number;
          };
        } catch {
          return;
        }

        if (msg.type === 'system' && msg.event === 'snapshot' && typeof msg.lastSeq === 'number') {
          if (lastSeq === 0 && msg.lastSeq > 0) {
            lastSeq = msg.lastSeq;
          }
          return;
        }

        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          if (seenSeqs.has(msg.seq)) {
            duplicateSeqs += 1;
            return;
          }
          seenSeqs.add(msg.seq);
          if (lastSeq > 0 && msg.seq !== lastSeq + 1) {
            missingSeqGaps += 1;
            console.error(
              JSON.stringify({ event: 'seq_gap', expected: lastSeq + 1, got: msg.seq })
            );
          }
          lastSeq = msg.seq;
          totalBallsReceived += 1;
          const delta = now - lastBallAt;
          if (totalBallsReceived > 1 && delta > maxGapBetweenBallsMs) {
            maxGapBetweenBallsMs = delta;
          }
          lastBallAt = now;
        }
      });
    });
  };

  await connectWs();

  let nextReconnectAt = Date.now() + cfg.reconnectEveryMs;

  while (Date.now() < endAt) {
    await new Promise((r) => setTimeout(r, 10_000));

    try {
      const res = await fetch(`${cfg.httpBaseUrl}/api/health`);
      healthChecks += 1;
      if (!res.ok) {
        healthFailures += 1;
      }
    } catch {
      healthChecks += 1;
      healthFailures += 1;
    }

    if (Date.now() >= nextReconnectAt) {
      reconnectCycles += 1;
      const sinceBeforeDrop = lastSeq;
      closedIntentionally = true;
      socketHolder.ws?.close();
      socketHolder.ws = null;
      // Wait 10 seconds (3+ simulated balls) before reconnecting with since
      await new Promise((r) => setTimeout(r, Math.min(10_000, Math.max(2000, endAt - Date.now()))));
      closedIntentionally = false;
      if (Date.now() < endAt) {
        await connectWs(sinceBeforeDrop);
      }
      nextReconnectAt = Date.now() + cfg.reconnectEveryMs;
    }
  }

  closedIntentionally = true;
  socketHolder.ws?.close();

  const elapsedMs = Date.now() - startedAt;
  const passed =
    totalBallsReceived > 0 &&
    duplicateSeqs === 0 &&
    missingSeqGaps === 0 &&
    healthFailures === 0;

  const summary = {
    status: passed ? 'PASS' : 'FAIL',
    target: cfg.httpBaseUrl,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date().toISOString(),
    elapsedMs,
    totalBallsReceived,
    finalSeq: lastSeq,
    duplicateSeqs,
    missingSeqGaps,
    reconnectCycles,
    healthChecks,
    healthFailures,
    maxGapBetweenBallsMs,
  };

  if (cfg.outputFile) {
    await writeFile(cfg.outputFile, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  }

  console.log(JSON.stringify(summary, null, 2));
  if (!passed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ status: 'FAIL', error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
