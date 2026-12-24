import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createDbPool } from '../../server/src/db/client.js';
import { runMigrations } from '../../server/src/db/migrate.js';
import { SimulatorLockRepository } from '../../server/src/repositories/lockRepo.js';
import { MatchRepository } from '../../server/src/repositories/matchRepo.js';
import { startServer } from '../../server/src/index.js';

describe('Restart Recovery & Leader Lock Continuity', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'krikbuzz-pglite-'));

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('resumes seq monotonically after server shutdown and restart without skipping or duplicating', async () => {
    const srv1 = await startServer({
      NODE_ENV: 'test',
      PORT: '0',
      DATABASE_URL: undefined,
      DB_DRIVER: 'pglite',
      PGLITE_DATA_DIR: tempDir,
      SIMULATOR_ENABLED: 'false',
      AI_COMMENTARY_PROVIDER: 'disabled',
      LOG_SILENT: 'true',
    });

    const seqs1: number[] = [];
    for (let i = 0; i < 8; i++) {
      const ball = await srv1.simulator.step();
      seqs1.push(ball!.seq);
    }
    expect(seqs1).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    await srv1.shutdown();

    const srv2 = await startServer({
      NODE_ENV: 'test',
      PORT: '0',
      DATABASE_URL: undefined,
      DB_DRIVER: 'pglite',
      PGLITE_DATA_DIR: tempDir,
      SIMULATOR_ENABLED: 'false',
      AI_COMMENTARY_PROVIDER: 'disabled',
      LOG_SILENT: 'true',
    });

    expect(srv2.simulator.getLatestSeq()).toBe(8);
    const seqs2: number[] = [];
    for (let i = 0; i < 4; i++) {
      const ball = await srv2.simulator.step();
      seqs2.push(ball!.seq);
    }
    expect(seqs2).toEqual([9, 10, 11, 12]);

    const res = await fetch(`http://127.0.0.1:${srv2.port}/api/matches/demo/balls?since=0`);
    const data = (await res.json()) as { balls: Array<{ seq: number }> };
    expect(data.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

    await srv2.shutdown();
  });

  it('prevents two simulator instances from holding the lock concurrently', async () => {
    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    const lockRepo = new SimulatorLockRepository(db, 15);
    expect(await lockRepo.tryAcquireOrRenew('demo', 'holder-A')).toBe(true);
    expect(await lockRepo.tryAcquireOrRenew('demo', 'holder-B')).toBe(false);
    expect(await lockRepo.tryAcquireOrRenew('demo', 'holder-A')).toBe(true);

    await lockRepo.release('demo', 'holder-A');
    expect(await lockRepo.tryAcquireOrRenew('demo', 'holder-B')).toBe(true);

    await db.close();
  });
});
