import { createServer, type Server } from 'node:http';
import { createApp } from './app.js';
import { loadEnv, type AppEnv } from './config/env.js';
import { createDbPool, type DbPool } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { BallRepository } from './repositories/ballRepo.js';
import { ChatRepository } from './repositories/chatRepo.js';
import { SimulatorLockRepository } from './repositories/lockRepo.js';
import { MatchRepository } from './repositories/matchRepo.js';
import { PredictionRepository } from './repositories/predictionRepo.js';
import { QuotaRepository } from './repositories/quotaRepo.js';
import { SummaryRepository } from './repositories/summaryRepo.js';
import { UserRepository } from './repositories/userRepo.js';
import { AskMatchService } from './services/ai/ask.js';
import { buildFallbackCommentary, CommentaryService } from './services/ai/commentary.js';
import { InningsSummaryService } from './services/ai/inningsSummary.js';
import { ChatModerationService } from './services/ai/moderation.js';
import {
  buildCommentaryProviderEntries,
  buildDefaultQuotaSpecs,
  createAiProvider,
  fetchOpenRouterKeyQuota,
  GroqAiProvider,
  OpenRouterAiProvider,
} from './services/ai/provider.js';
import { QuotaBudgetTracker } from './services/ai/quotaBudget.js';
import { PredictionService } from './services/predictionService.js';
import { RetentionService } from './services/retention.js';
import { MatchSimulatorRunner } from './simulator/runner.js';
import { SlidingWindowRateLimiter } from './utils/rateLimiter.js';
import { createLogger } from './utils/logger.js';
import { MatchWsHub } from './ws/hub.js';

const log = createLogger('server');

export interface RunningServer {
  env: AppEnv;
  db: DbPool;
  httpServer: Server;
  wsHub: MatchWsHub;
  simulator: MatchSimulatorRunner;
  commentaryService: CommentaryService;
  userRepo: UserRepository;
  predictionRepo: PredictionRepository;
  chatRepo: ChatRepository;
  port: number;
  shutdown: () => Promise<void>;
}

export async function startServer(
  envOverrides?: Partial<Record<string, string | undefined>>
): Promise<RunningServer> {
  const env = loadEnv(envOverrides);
  const db = createDbPool(env);
  await runMigrations(db);

  const userRepo = new UserRepository(db);
  const matchRepo = new MatchRepository(db);
  const ballRepo = new BallRepository(db);
  const lockRepo = new SimulatorLockRepository(db);
  const predictionRepo = new PredictionRepository(db);
  const chatRepo = new ChatRepository(db);
  const quotaRepo = new QuotaRepository(db);
  const summaryRepo = new SummaryRepository(db);

  await matchRepo.ensureDemoMatchSeeded();

  if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
    await userRepo.seedAccountIdempotent({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
      name: env.ADMIN_NAME,
      role: 'admin',
      resetPassword: env.RESET_SEED_PASSWORDS,
    });
  } else {
    log.warn('ADMIN_EMAIL/ADMIN_PASSWORD not set; no admin account seeded on startup');
  }

  if (env.DEMO_FAN_EMAIL && env.DEMO_FAN_PASSWORD) {
    await userRepo.seedAccountIdempotent({
      email: env.DEMO_FAN_EMAIL,
      password: env.DEMO_FAN_PASSWORD,
      name: env.DEMO_FAN_NAME,
      role: 'fan',
      resetPassword: env.RESET_SEED_PASSWORDS,
    });
  }

  const wsHub = new MatchWsHub(matchRepo, ballRepo);
  const quotaBudget = new QuotaBudgetTracker(buildDefaultQuotaSpecs(env), quotaRepo);
  await quotaBudget.hydrateFromDb();

  if (env.OPENROUTER_API_KEY && env.NODE_ENV !== 'test') {
    void fetchOpenRouterKeyQuota(env.OPENROUTER_API_KEY).then((keyQuota) => {
      if (!keyQuota) return;
      const safeBudget = Math.max(0, Math.floor(keyQuota.limit * 0.8));
      const configuredCap = Math.min(safeBudget, env.AI_OPENROUTER_DAILY_LIMIT);
      quotaBudget.setSharedProviderDailyCap('openrouter', configuredCap, keyQuota.used);
      log.info('Synced OpenRouter free-tier daily quota from /api/v1/auth/key', {
        accountLimit: keyQuota.limit,
        accountUsed: keyQuota.used,
        configuredDailyCap: configuredCap,
      });
    });
  }

  const commentaryProviders = buildCommentaryProviderEntries(env);
  const moderationProvider = createAiProvider(env.AI_MODERATION_PROVIDER, env.GEMINI_API_KEY);
  const askProvider = createAiProvider(env.AI_ASK_PROVIDER, env.GEMINI_API_KEY);

  const authIpLimiter = new SlidingWindowRateLimiter(30, 60_000);
  const chatLimiter = new SlidingWindowRateLimiter(5, 10_000);
  const askLimiter = new SlidingWindowRateLimiter(10, 60_000);

  const predictionService = new PredictionService(predictionRepo, wsHub);
  const moderationService = new ChatModerationService(
    moderationProvider,
    env.AI_MODERATION_MODEL,
    4000
  );
  const askService = new AskMatchService(askProvider, env.AI_ASK_MODEL, 4500);
  const retentionService = new RetentionService(db);

  const summaryTargets = [];
  if (askProvider) {
    summaryTargets.push({ provider: askProvider, model: env.AI_ASK_MODEL, timeoutMs: 4500 });
  }
  if (env.AI_ASK_PROVIDER !== 'mock' && env.AI_ASK_PROVIDER !== 'disabled' && env.GROQ_API_KEY) {
    const groqSummaryProvider = new GroqAiProvider(env.GROQ_API_KEY);
    for (const groqModel of env.groqModelList) {
      summaryTargets.push({
        provider: groqSummaryProvider,
        model: groqModel,
        timeoutMs: env.AI_GROQ_TIMEOUT_MS,
      });
    }
  }
  if (env.AI_ASK_PROVIDER !== 'mock' && env.AI_ASK_PROVIDER !== 'disabled' && env.OPENROUTER_API_KEY) {
    const orSummaryProvider = new OpenRouterAiProvider(env.OPENROUTER_API_KEY, env.APP_BASE_URL);
    for (const orModel of env.openRouterModelList) {
      summaryTargets.push({
        provider: orSummaryProvider,
        model: orModel,
        timeoutMs: env.AI_OPENROUTER_TIMEOUT_MS,
      });
    }
  }
  const inningsSummaryService = new InningsSummaryService(
    summaryTargets,
    summaryRepo,
    ballRepo,
    matchRepo,
    wsHub
  );

  let simulatorRef: MatchSimulatorRunner | null = null;
  const commentaryService = new CommentaryService(
    commentaryProviders[0]?.provider ?? null,
    ballRepo,
    wsHub,
    {
      providers: commentaryProviders,
      budgetTracker: quotaBudget,
      concurrency: env.AI_COMMENTARY_CONCURRENCY,
      circuitOpenThreshold: env.NODE_ENV === 'test' ? 3 : 8,
      unpacedTransientStepsMs: env.NODE_ENV === 'test' ? undefined : [0],
      getLatestSeq: () => simulatorRef?.getLatestSeq() ?? 0,
    }
  );

  const simulator = new MatchSimulatorRunner(matchRepo, ballRepo, lockRepo, wsHub, commentaryService, {
    tickMs: env.SIMULATOR_TICK_MS,
    hooks: {
      onOverCompleted: async (info) => {
        await predictionService.handleOverCompleted(info);
      },
      onInningsEnded: async (info) => {
        await predictionService.handleInningsEnded({
          matchId: info.matchId,
          cycle: info.cycle,
          innings: info.innings,
          lastStartedOver: info.lastStartedOver,
        });
        void inningsSummaryService
          .generateAndPublish(info.matchId, info.cycle, info.innings)
          .catch((err) => {
            log.warn('Async innings summary generation failed', { err });
          });
        if (info.innings === 2) {
          void retentionService.pruneOldHistory(info.matchId).catch((err) => {
            log.warn('Post-cycle retention cleanup failed', { err });
          });
        }
      },
      onRecover: async (matchId) => {
        await predictionService.reconcilePendingSettlements(matchId);
        const currentMatch = await matchRepo.findById(matchId);
        if (currentMatch && (currentMatch.status === 'innings_break' || currentMatch.status === 'completed')) {
          const targetInnings: 1 | 2 = currentMatch.status === 'completed' ? 2 : 1;
          void inningsSummaryService
            .generateAndPublish(matchId, currentMatch.cycle, targetInnings)
            .catch((err) => {
              log.warn('Recovery innings summary generation failed', { err });
            });
        }
      },
    },
  });
  simulatorRef = simulator;

  await simulator.initializeFromDb();

  const sweepOrphanCommentary = async () => {
    try {
      const fixed = await ballRepo.reconcileStaleNullCommentary('demo', buildFallbackCommentary, 9_000, 100);
      for (const b of fixed) {
        wsHub.broadcast('demo', {
          type: 'commentary',
          matchId: 'demo',
          seq: b.seq,
          commentary: b.commentary ?? '',
          commentarySource: 'fallback',
          commentaryProvider: 'fallback',
          commentaryModel: null,
        });
      }
      if (fixed.length > 0) {
        log.info('Settled stale NULL commentary rows via deterministic fallback', { count: fixed.length });
      }
    } catch (err) {
      log.warn('Stale commentary sweep skipped', { err });
    }
  };
  await sweepOrphanCommentary();

  let staleSweepTimer: NodeJS.Timeout | null = null;
  if (env.NODE_ENV !== 'test') {
    retentionService.startPeriodic();
    staleSweepTimer = setInterval(() => {
      void sweepOrphanCommentary();
    }, 10_000);
    staleSweepTimer.unref();
  }

  const app = createApp({
    env,
    db,
    userRepo,
    matchRepo,
    ballRepo,
    predictionRepo,
    chatRepo,
    summaryRepo,
    wsHub,
    simulator,
    moderationService,
    askService,
    authIpLimiter,
    chatLimiter,
    askLimiter,
    getHealthExtra: () => ({ aiQuota: commentaryService.getHealthSnapshot() }),
  });

  const httpServer = createServer(app);
  httpServer.on('upgrade', (req, socket, head) => {
    const handled = wsHub.handleUpgrade(req, socket, head);
    if (!handled) {
      socket.destroy();
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(env.PORT, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : env.PORT;

  if (env.SIMULATOR_ENABLED) {
    await simulator.start();
  }

  log.info('Krikbuzz Live server started', {
    port: actualPort,
    nodeEnv: env.NODE_ENV,
    dbDriver: db.driver,
    simulatorEnabled: env.SIMULATOR_ENABLED,
    lastSeq: simulator.getLatestSeq(),
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('Graceful shutdown initiated');

    if (staleSweepTimer) {
      clearInterval(staleSweepTimer);
      staleSweepTimer = null;
    }
    retentionService.stop();
    authIpLimiter.close();
    chatLimiter.close();
    askLimiter.close();
    await simulator.stop();
    await commentaryService.stop();
    await wsHub.close();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
    await db.close();
    log.info('Graceful shutdown complete');
  };

  return {
    env,
    db,
    httpServer,
    wsHub,
    simulator,
    commentaryService,
    userRepo,
    predictionRepo,
    chatRepo,
    port: actualPort,
    shutdown,
  };
}

const isEntrypoint =
  process.argv[1] &&
  (process.argv[1].endsWith('/server/src/index.ts') ||
    process.argv[1].endsWith('/server/src/index.js'));

if (isEntrypoint) {
  startServer()
    .then((server) => {
      const handleSignal = (signal: string) => {
        log.info('Received shutdown signal', { signal });
        void server
          .shutdown()
          .then(() => process.exit(0))
          .catch((err) => {
            log.error('Shutdown error', { err });
            process.exit(1);
          });
      };

      process.on('SIGINT', () => handleSignal('SIGINT'));
      process.on('SIGTERM', () => handleSignal('SIGTERM'));
    })
    .catch((err) => {
      log.error('Fatal server startup error', { err });
      process.exit(1);
    });
}
