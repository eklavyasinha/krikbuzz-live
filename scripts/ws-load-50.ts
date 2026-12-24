import WebSocket from 'ws';

interface Args {
  wsBaseUrl: string;
  httpBaseUrl: string;
  clients: number;
  targetBalls: number;
  timeoutMs: number;
}

function parseArgs(): Args {
  const args = process.argv.slice(2);
  const getFlag = (name: string, fallback: string) => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? args[idx + 1]! : fallback;
  };
  const httpBaseUrl = getFlag('--http', process.env.TARGET_HTTP_URL ?? 'http://localhost:4000');
  const wsDefault = httpBaseUrl.replace(/^http/, 'ws');
  return {
    httpBaseUrl,
    wsBaseUrl: getFlag('--ws', process.env.TARGET_WS_URL ?? wsDefault),
    clients: Number(getFlag('--clients', '50')),
    targetBalls: Number(getFlag('--balls', '3')),
    timeoutMs: Number(getFlag('--timeout-ms', '30000')),
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)]!;
}

async function main() {
  const cfg = parseArgs();

  const healthRes = await fetch(`${cfg.httpBaseUrl}/api/health`);
  if (!healthRes.ok) {
    throw new Error(`Health check failed with status ${healthRes.status}`);
  }

  const sockets: WebSocket[] = [];
  const seqFirstSeenAt = new Map<number, number>();
  const ballArrivalSpreadMs: number[] = [];
  const serverToClientLatencyMs: number[] = [];
  const seqCountsByClient = new Map<number, number[]>();
  const perSeqArrivalTimes = new Map<number, number[]>();
  const duplicateSeqs: Array<{ client: number; seq: number }> = [];
  const outOfOrder: Array<{ client: number; prev: number; seq: number }> = [];

  await Promise.all(
    Array.from({ length: cfg.clients }, (_, idx) => {
      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${cfg.wsBaseUrl}/ws?matchId=demo`);
        sockets.push(ws);
        seqCountsByClient.set(idx, []);
        let lastSeq = -1;
        const seen = new Set<number>();

        const timer = setTimeout(() => reject(new Error(`Client ${idx} connect timeout`)), 10_000);

        ws.on('open', () => {
          clearTimeout(timer);
          resolve();
        });

        ws.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });

        ws.on('message', (raw) => {
          const recvAt = Date.now();
          let msg: { type?: string; seq?: number; createdAt?: string };
          try {
            msg = JSON.parse(raw.toString('utf8')) as {
              type?: string;
              seq?: number;
              createdAt?: string;
            };
          } catch {
            return;
          }

          if (msg.type === 'ball' && typeof msg.seq === 'number') {
            if (seen.has(msg.seq)) {
              duplicateSeqs.push({ client: idx, seq: msg.seq });
              return;
            }
            seen.add(msg.seq);
            if (msg.seq <= lastSeq) {
              outOfOrder.push({ client: idx, prev: lastSeq, seq: msg.seq });
            }
            lastSeq = msg.seq;
            seqCountsByClient.get(idx)!.push(msg.seq);

            if (!seqFirstSeenAt.has(msg.seq)) {
              seqFirstSeenAt.set(msg.seq, recvAt);
            }
            const arr = perSeqArrivalTimes.get(msg.seq) ?? [];
            arr.push(recvAt);
            perSeqArrivalTimes.set(msg.seq, arr);

            if (msg.createdAt) {
              const createdMs = Date.parse(msg.createdAt);
              if (!Number.isNaN(createdMs)) {
                serverToClientLatencyMs.push(Math.max(0, recvAt - createdMs));
              }
            }
          }
        });
      });
    })
  );

  const deadline = Date.now() + cfg.timeoutMs;
  let observedFullSeqs = 0;

  while (Date.now() < deadline) {
    observedFullSeqs = 0;
    for (const times of perSeqArrivalTimes.values()) {
      if (times.length === cfg.clients) {
        observedFullSeqs += 1;
      }
    }
    if (observedFullSeqs >= cfg.targetBalls) {
      break;
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  for (const ws of sockets) {
    ws.close();
  }

  const completedSeqs = Array.from(perSeqArrivalTimes.entries())
    .filter(([, times]) => times.length === cfg.clients)
    .map(([seq]) => seq)
    .sort((a, b) => a - b);

  for (const seq of completedSeqs) {
    const times = perSeqArrivalTimes.get(seq)!;
    const minT = Math.min(...times);
    const maxT = Math.max(...times);
    ballArrivalSpreadMs.push(maxT - minT);
  }

  const sortedSpread = [...ballArrivalSpreadMs].sort((a, b) => a - b);
  const sortedE2E = [...serverToClientLatencyMs].sort((a, b) => a - b);
  const maxSpread = sortedSpread.at(-1) ?? -1;
  const maxE2E = sortedE2E.at(-1) ?? -1;

  const passed =
    completedSeqs.length >= cfg.targetBalls &&
    duplicateSeqs.length === 0 &&
    outOfOrder.length === 0 &&
    maxSpread >= 0 &&
    maxSpread < 1000;

  const report = {
    status: passed ? 'PASS' : 'FAIL',
    target: cfg.wsBaseUrl,
    clientsConnected: cfg.clients,
    targetBalls: cfg.targetBalls,
    completedBroadcastSeqs: completedSeqs.length,
    duplicateCount: duplicateSeqs.length,
    outOfOrderCount: outOfOrder.length,
    fanoutSpreadMs: {
      min: sortedSpread[0] ?? null,
      p50: percentile(sortedSpread, 50),
      p95: percentile(sortedSpread, 95),
      max: maxSpread >= 0 ? maxSpread : null,
    },
    clockOffsetNotice: 'createdToReceiveMs depends on local vs server clock skew; fanoutSpreadMs measures first-to-last client arrival delta.',
    createdToReceiveMs: {
      min: sortedE2E[0] ?? null,
      p50: percentile(sortedE2E, 50),
      p95: percentile(sortedE2E, 95),
      max: maxE2E >= 0 ? maxE2E : null,
    },
  };

  console.log(JSON.stringify(report, null, 2));
  if (!passed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ status: 'FAIL', error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
