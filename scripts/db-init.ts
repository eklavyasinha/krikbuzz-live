import { loadEnv } from '../server/src/config/env.js';
import { createDbPool } from '../server/src/db/client.js';
import { runMigrations } from '../server/src/db/migrate.js';
import { MatchRepository } from '../server/src/repositories/matchRepo.js';
import { createLogger } from '../server/src/utils/logger.js';

const log = createLogger('script:db-init');

async function main() {
  const env = loadEnv();
  const db = createDbPool(env);
  try {
    const ping = await db.ping(3000);
    if (!ping.ok) {
      throw new Error(`Database ping failed: ${ping.error}`);
    }
    const applied = await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const demo = await matchRepo.ensureDemoMatchSeeded();

    const explainRes = await db.query<{ 'QUERY PLAN': string }>(
      "EXPLAIN SELECT seq FROM balls WHERE match_id = 'demo' AND seq > 0 ORDER BY seq ASC LIMIT 500"
    );

    log.info('Database initialized and verified', {
      driver: db.driver,
      latencyMs: ping.latencyMs,
      newlyAppliedMigrations: applied,
      demoMatchId: demo.id,
      demoLastSeq: demo.lastSeq,
      queryPlanLines: explainRes.rows.map((r) => r['QUERY PLAN']),
    });
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  log.error('db:init failed', { err });
  process.exit(1);
});
