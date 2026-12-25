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
import type { ChatRepository } from './repositories/chatRepo.js';
import type { MatchRepository } from './repositories/matchRepo.js';
import type { PredictionRepository } from './repositories/predictionRepo.js';
import type { SummaryRepository } from './repositories/summaryRepo.js';
import type { UserRepository } from './repositories/userRepo.js';
import { createAskRouter } from './routes/ask.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter } from './routes/chat.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPredictionsRouter } from './routes/predictions.js';
import { createSimulateRouter } from './routes/simulate.js';
import type { AskMatchService } from './services/ai/ask.js';
import type { ChatModerationService } from './services/ai/moderation.js';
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
  predictionRepo: PredictionRepository;
  chatRepo: ChatRepository;
  summaryRepo?: SummaryRepository;
  wsHub: MatchWsHub;
  simulator: MatchSimulatorRunner;
  moderationService: ChatModerationService;
  askService: AskMatchService;
  authIpLimiter: SlidingWindowRateLimiter;
  chatLimiter: SlidingWindowRateLimiter;
  askLimiter: SlidingWindowRateLimiter;
  getHealthExtra?: () => Record<string, unknown>;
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
  app.set('trust proxy', deps.env.TRUST_PROXY_HOPS);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );

  // Never allow stale browser/CDN caching of live match/ball/leaderboard API responses
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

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
      ...(deps.getHealthExtra ? deps.getHealthExtra() : {}),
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

  app.use('/api', createMatchesRouter(deps.matchRepo, deps.ballRepo, deps.summaryRepo));

  app.use(
    '/api',
    createPredictionsRouter({
      matchRepo: deps.matchRepo,
      predictionRepo: deps.predictionRepo,
      requireAuth,
    })
  );

  app.use(
    '/api',
    createChatRouter({
      matchRepo: deps.matchRepo,
      chatRepo: deps.chatRepo,
      moderationService: deps.moderationService,
      chatLimiter: deps.chatLimiter,
      wsHub: deps.wsHub,
      requireAuth,
    })
  );

  app.use(
    '/api',
    createAskRouter({
      matchRepo: deps.matchRepo,
      ballRepo: deps.ballRepo,
      askService: deps.askService,
      askLimiter: deps.askLimiter,
      requireAuth,
    })
  );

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
    app.use(
      '/_next/static',
      express.static(resolve(webDist, '_next/static'), {
        maxAge: '365d',
        immutable: true,
      })
    );
    app.use(
      express.static(webDist, {
        extensions: ['html'],
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('.html') ||
            filePath.endsWith('/sw.js') ||
            filePath.endsWith('\\sw.js') ||
            filePath.endsWith('.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(resolve(webDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(200).json({
        service: 'krikbuzz-live',
        phase: 'phase-3-core-backend-complete',
        health: '/api/health',
        matches: '/api/matches',
        ws: '/ws?matchId=demo',
      });
    });
  }

  app.use(errorHandler);
  return app;
}
