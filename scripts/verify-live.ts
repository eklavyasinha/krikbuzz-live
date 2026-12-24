import WebSocket from 'ws';

async function main() {
  const args = process.argv.slice(2);
  const urlIdx = args.indexOf('--http');
  const httpBaseUrl = urlIdx >= 0 && args[urlIdx + 1]
    ? args[urlIdx + 1]!
    : process.env.TARGET_HTTP_URL ?? 'http://localhost:4000';
  const wsBaseUrl = httpBaseUrl.replace(/^http/, 'ws');

  const healthRes = await fetch(`${httpBaseUrl}/api/health`);
  const healthJson = (await healthRes.json()) as { status?: string };
  if (healthRes.status !== 200 || healthJson.status !== 'ok') {
    throw new Error(`/api/health invalid: ${healthRes.status} ${JSON.stringify(healthJson)}`);
  }

  const matchesRes = await fetch(`${httpBaseUrl}/api/matches`);
  const matchesJson = (await matchesRes.json()) as { matches?: Array<{ id: string }> };
  if (!matchesRes.ok || !matchesJson.matches?.some((m) => m.id === 'demo')) {
    throw new Error('Demo match missing from /api/matches');
  }

  // Connect live WS, record 2 balls, disconnect, miss >= 2 balls, reconnect with since
  const firstBatch: number[] = [];
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo`);
    const timer = setTimeout(() => reject(new Error('Timeout waiting for initial balls')), 20_000);
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as { type?: string; seq?: number };
      if (msg.type === 'ball' && typeof msg.seq === 'number') {
        firstBatch.push(msg.seq);
        if (firstBatch.length >= 2) {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      }
    });
  });

  const disconnectAtSeq = firstBatch[firstBatch.length - 1]!;
  // Wait ~7s so at least 2 balls generate while disconnected
  await new Promise((r) => setTimeout(r, 7_000));

  const replayedSeqs: number[] = [];
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=${disconnectAtSeq}`);
    const timer = setTimeout(() => reject(new Error('Timeout waiting for replay+live balls')), 20_000);
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as { type?: string; seq?: number };
      if (msg.type === 'ball' && typeof msg.seq === 'number') {
        replayedSeqs.push(msg.seq);
        if (replayedSeqs.length >= 3) {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      }
    });
  });

  for (let i = 0; i < replayedSeqs.length; i++) {
    const expected = disconnectAtSeq + 1 + i;
    if (replayedSeqs[i] !== expected) {
      throw new Error(`Replay mismatch at index ${i}: expected ${expected}, got ${replayedSeqs[i]}`);
    }
  }

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        httpBaseUrl,
        initialSeqs: firstBatch,
        disconnectAtSeq,
        replayedAndLiveSeqs: replayedSeqs,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(JSON.stringify({ status: 'FAIL', error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
