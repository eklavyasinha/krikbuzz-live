import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { AppEnv } from './config/env.js';
import type { DbPool } from './db/client.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import type { BallRepository } from './repositories/ballRepo.js';
import type { MatchRepository } from './repositories/matchRepo.js';
import type { UserRepository } from './repositories/userRepo.js';
import { createAuthRouter } from './routes/auth.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { createSimulateRouter } from './routes/simulate.js';
import type { MatchSimulatorRunner } from './simulator/runner.js';
import type { SlidingWindowRateLimiter } from './utils/rateLimiter.js';
import { createLogger } from './utils/logger.js';
import type { MatchWsHub } from './ws/hub.js';

const log = createLogger('http:app');

export interface AppDependencies {
  env: AppEnv;
  db: DbPool;
  userRepo: UserRepository;
  matchRepo: MatchRepository;
  ballRepo: BallRepository;
  wsHub: MatchWsHub;
  simulator: MatchSimulatorRunner;
  authIpLimiter: SlidingWindowRateLimiter;
}

function findWebDistDir(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(process.cwd(), 'web/out'),
    resolve(here, '../../../web/out'),
    resolve(here, '../../../../web/out'),
  ];
  for (const candidate of candidates) {
    if (existsSync(resolve(candidate, 'index.html'))) {
      return candidate;
    }
  }
  return null;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );

  const allowedOrigins = deps.env.CORS_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
          return cb(null, true);
        }
        return cb(null, false);
      },
      credentials: false,
    })
  );

  app.use(express.json({ limit: '16kb' }));

  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      if (req.path === '/api/health' && res.statusCode === 200) return;
      log.info('HTTP request', {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        latencyMs: Date.now() - started,
      });
    });
    next();
  });

  const requireAuth = createAuthMiddleware(deps.env.resolvedJwtSecret, deps.userRepo);

  app.use(
    '/api',
    createHealthRouter(deps.db, () => ({
      wsConnections: deps.wsHub.getConnectionCount(),
      simulatorStatus: deps.simulator.getStatus(),
      lastSeq: deps.simulator.getLatestSeq(),
    }))
  );

  app.use(
    '/api',
    createAuthRouter({
      userRepo: deps.userRepo,
      jwtSecret: deps.env.resolvedJwtSecret,
      jwtExpiresIn: deps.env.JWT_EXPIRES_IN,
      requireAuth,
      authIpLimiter: deps.authIpLimiter,
    })
  );

  app.use('/api', createMatchesRouter(deps.matchRepo, deps.ballRepo));

  app.use(
    '/api',
    createSimulateRouter({
      matchRepo: deps.matchRepo,
      simulator: deps.simulator,
      requireAuth,
    })
  );

  // Unknown /api routes return structured JSON 404
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `Route ${req.method} ${req.originalUrl} not found`,
      },
    });
  });

  const webDist = findWebDistDir();
  if (webDist) {
    app.use(express.static(webDist, { extensions: ['html'] }));
    app.get('*', (_req, res) => {
      res.sendFile(resolve(webDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(200).json({
        service: 'krikbuzz-live',
        phase: 'phase-2-auth-and-simulator',
        health: '/api/health',
        matches: '/api/matches',
        ws: '/ws?matchId=demo',
      });
    });
  }

  app.use(errorHandler);
  return app;
}
