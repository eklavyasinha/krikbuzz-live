import { createServer, type Server } from 'node:http';
import { createApp } from './app.js';
import { loadEnv, type AppEnv } from './config/env.js';
import { createDbPool, type DbPool } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { BallRepository } from './repositories/ballRepo.js';
import { SimulatorLockRepository } from './repositories/lockRepo.js';
import { MatchRepository } from './repositories/matchRepo.js';
import { CommentaryService } from './services/ai/commentary.js';
import { createAiProvider } from './services/ai/provider.js';
import { MatchSimulatorRunner } from './simulator/runner.js';
import { MatchWsHub } from './ws/hub.js';
import { createLogger } from './utils/logger.js';

const log = createLogger('server');

export interface RunningServer {
  env: AppEnv;
  db: DbPool;
  httpServer: Server;
  wsHub: MatchWsHub;
  simulator: MatchSimulatorRunner;
  commentaryService: CommentaryService;
  port: number;
  shutdown: () => Promise<void>;
}

export async function startServer(
  envOverrides?: Partial<Record<string, string | undefined>>
): Promise<RunningServer> {
  const env = loadEnv(envOverrides);
  const db = createDbPool(env);
  await runMigrations(db);

  const matchRepo = new MatchRepository(db);
  const ballRepo = new BallRepository(db);
  const lockRepo = new SimulatorLockRepository(db);

  await matchRepo.ensureDemoMatchSeeded();

  const wsHub = new MatchWsHub(matchRepo, ballRepo);
  const commentaryProvider = createAiProvider(env.AI_COMMENTARY_PROVIDER, env.GEMINI_API_KEY);

  let simulatorRef: MatchSimulatorRunner | null = null;
  const commentaryService = new CommentaryService(commentaryProvider, ballRepo, wsHub, {
    models: env.commentaryModelList,
    maxRpm: env.AI_COMMENTARY_RPM,
    concurrency: env.AI_COMMENTARY_CONCURRENCY,
    timeoutMs: env.AI_COMMENTARY_TIMEOUT_MS,
    getLatestSeq: () => simulatorRef?.getLatestSeq() ?? 0,
  });

  const simulator = new MatchSimulatorRunner(matchRepo, ballRepo, lockRepo, wsHub, commentaryService, {
    tickMs: env.SIMULATOR_TICK_MS,
  });
  simulatorRef = simulator;

  await simulator.initializeFromDb();

  const app = createApp({
    env,
    db,
    matchRepo,
    ballRepo,
    wsHub,
    simulator,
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
