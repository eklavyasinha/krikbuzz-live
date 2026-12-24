import { Router } from 'express';
import type { DbPool } from '../db/client.js';

export function createHealthRouter(db: DbPool, getExtra?: () => Record<string, unknown>): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const dbHealth = await db.ping(1000);
    res.status(200).json({
      status: 'ok',
      db: dbHealth.ok ? 'ok' : 'unavailable',
      dbDriver: dbHealth.driver,
      dbLatencyMs: dbHealth.latencyMs,
      uptimeSeconds: Math.floor(process.uptime()),
      ...(getExtra ? getExtra() : {}),
    });
  });

  router.get('/health/ready', async (_req, res) => {
    const dbHealth = await db.ping(1500);
    if (!dbHealth.ok) {
      res.status(503).json({
        error: {
          code: 'DB_UNAVAILABLE',
          message: 'Database connection check failed',
        },
      });
      return;
    }

    res.status(200).json({
      status: 'ok',
      db: 'ok',
      dbDriver: dbHealth.driver,
      dbLatencyMs: dbHealth.latencyMs,
      ...(getExtra ? getExtra() : {}),
    });
  });

  return router;
}
