import { writeFile } from 'node:fs/promises';
import { loadEnv } from '../server/src/config/env.js';
import { createDbPool } from '../server/src/db/client.js';
import { runMigrations } from '../server/src/db/migrate.js';
import { BallRepository } from '../server/src/repositories/ballRepo.js';
import { MatchRepository } from '../server/src/repositories/matchRepo.js';
import { CommentaryService } from '../server/src/services/ai/commentary.js';
import {
  buildCommentaryProviderEntries,
  buildDefaultQuotaSpecs,
} from '../server/src/services/ai/provider.js';
import { QuotaBudgetTracker } from '../server/src/services/ai/quotaBudget.js';
import { createInitialInningsState, generateNextDelivery } from '../server/src/simulator/engine.js';
import { DEMO_MATCH_ID } from '../server/src/simulator/teams.js';

interface BenchmarkArgs {
  balls: number;
  intervalMs: number;
  useMock: boolean;
  outFile?: string;
}

function parseArgs(): BenchmarkArgs {
  const args = process.argv.slice(2);
  const getFlag = (name: string, fallback: string) => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? args[idx + 1]! : fallback;
  };
  const outIdx = args.indexOf('--out');
  return {
    balls: Number(getFlag('--balls', '600')),
    intervalMs: Number(getFlag('--interval-ms', '3000')),
    useMock: args.includes('--mock'),
    outFile: outIdx >= 0 ? args[outIdx + 1] : undefined,
  };
}

async function main() {
  const cfg = parseArgs();
  const usePostgres = process.argv.includes('--use-postgres');
  const env = loadEnv({
    DB_DRIVER: usePostgres && process.env.DATABASE_URL ? 'postgres' : 'pglite',
    PGLITE_DATA_DIR: 'memory',
    AI_COMMENTARY_PROVIDER: cfg.useMock
      ? 'mock'
      : process.env.AI_COMMENTARY_PROVIDER === 'groq'
        ? 'groq'
        : process.env.AI_COMMENTARY_PROVIDER === 'openrouter'
          ? 'openrouter'
          : 'gemini',
  });

  if (!cfg.useMock && !env.GEMINI_API_KEY && !env.GROQ_API_KEY && !env.OPENROUTER_API_KEY) {
    const blocked = {
      status: 'BLOCKED',
      reason: 'Neither GEMINI_API_KEY, GROQ_API_KEY, nor OPENROUTER_API_KEY is set in .env; cannot run live AI commentary benchmark.',
      modelsConfigured: env.commentaryModelList,
      groqModelsConfigured: env.groqModelList,
      openRouterModelsConfigured: env.openRouterModelList,
      targetBalls: cfg.balls,
      intervalMs: cfg.intervalMs,
    };
    console.log(JSON.stringify(blocked, null, 2));
    process.exit(2);
  }

  const db = createDbPool(env);
  await runMigrations(db);
  const matchRepo = new MatchRepository(db);
  const ballRepo = new BallRepository(db);
  await matchRepo.ensureDemoMatchSeeded();

  const providers = buildCommentaryProviderEntries(env, { useMock: cfg.useMock });
  const budgetTracker = cfg.useMock
    ? undefined
    : new QuotaBudgetTracker(buildDefaultQuotaSpecs(env));
  let latestSeq = 0;

  const commentary = new CommentaryService(providers[0]?.provider ?? null, ballRepo, null, {
    providers,
    budgetTracker,
    concurrency: env.AI_COMMENTARY_CONCURRENCY,
    getLatestSeq: () => latestSeq,
  });

  let state = createInitialInningsState(DEMO_MATCH_ID, 1, 1, null);
  let cycle = 1;
  const startedAt = Date.now();

  for (let i = 0; i < cfg.balls; i++) {
    if (state.isComplete) {
      if (state.innings === 1) {
        state = createInitialInningsState(DEMO_MATCH_ID, cycle, 2, state.runs + 1);
      } else {
        cycle += 1;
        state = createInitialInningsState(DEMO_MATCH_ID, cycle, 1, null);
      }
    }

    const delivery = generateNextDelivery(state);
    const ball = await ballRepo.appendBallAtomic({
      matchId: DEMO_MATCH_ID,
      cycle: delivery.cycle,
      innings: delivery.innings,
      over: delivery.over,
      ballInOver: delivery.ballInOver,
      legalBall: delivery.legalBall,
      batter: delivery.batter,
      nonStriker: delivery.nonStriker,
      bowler: delivery.bowler,
      battingTeam: delivery.battingTeam,
      runsOffBat: delivery.runsOffBat,
      extrasType: delivery.extrasType,
      extrasRuns: delivery.extrasRuns,
      totalRuns: delivery.totalRuns,
      isWicket: delivery.isWicket,
      wicketType: delivery.wicketType,
      playerOut: delivery.playerOut,
      scoreRuns: delivery.scoreRuns,
      scoreWickets: delivery.scoreWickets,
      scoreLegalBalls: delivery.scoreLegalBalls,
      nextMatchStatus: delivery.nextMatchStatus,
      nextTarget: delivery.nextTarget,
    });

    latestSeq = ball.seq;
    commentary.enqueueForBall(ball);

    if (i < cfg.balls - 1 && cfg.intervalMs > 0) {
      await new Promise((r) => setTimeout(r, cfg.intervalMs));
    }
  }

  // Allow remaining queued items up to 15s to finish cleanly, then flush any remainder to fallback
  await commentary.queue.waitForIdle(15_000);
  await commentary.queue.drainAndStop(3_000);

  const elapsedMs = Date.now() - startedAt;
  const stats = commentary.queue.stats;
  const totalProcessed = stats.completedAi + stats.fallbackUsed;
  const aiCoverageRatio = totalProcessed > 0 ? Number((stats.completedAi / totalProcessed).toFixed(4)) : 0;
  const fallbackRatio = totalProcessed > 0 ? Number((stats.fallbackUsed / totalProcessed).toFixed(4)) : 0;
  const avgLatencyMs = stats.completedAi > 0 ? Math.round(stats.totalLatencyMs / stats.completedAi) : 0;
  const observedRpm = elapsedMs > 0 ? Number(((stats.completedAi * 60_000) / elapsedMs).toFixed(2)) : 0;

  const providerNames = providers.map((p) => p.provider.name);
  const resolvedMode =
    cfg.useMock || providerNames.includes('mock')
      ? 'mock-harness'
      : providerNames.includes('gemini') || providerNames.includes('groq') || providerNames.includes('openrouter')
        ? `live-${providerNames.join('+')}`
        : 'live-gemini';

  const report = {
    status: stats.completedAi > 0 ? 'PASS' : 'FAIL',
    mode: resolvedMode,
    providersConfigured: {
      gemini: providerNames.includes('gemini'),
      geminiFlash: providerNames.includes('gemini-flash'),
      groq: providerNames.includes('groq'),
      openrouter: providerNames.includes('openrouter'),
    },
    providerChain: providers.map((p) => `${p.provider.name}:${p.models.join(',')}`),
    models: env.commentaryModelList,
    groqModels: env.groqModelList,
    openRouterModels: env.openRouterModelList,
    configuredMaxRpm: env.AI_COMMENTARY_RPM,
    configuredGroqMaxRpm: env.AI_GROQ_RPM,
    targetBalls: cfg.balls,
    elapsedMs,
    completedAi: stats.completedAi,
    fallbackUsed: stats.fallbackUsed,
    droppedStale: stats.droppedStale,
    rateLimitedCount: stats.rateLimitedCount,
    aiCoverageRatio,
    fallbackRatio,
    avgLatencyMs,
    observedAiRpm: observedRpm,
    totalInputTokens: stats.totalInputTokens,
    totalOutputTokens: stats.totalOutputTokens,
    perProviderSuccess: stats.perProviderSuccess,
    perProviderFailure: stats.perProviderFailure,
    perModelSuccess: stats.perModelSuccess,
    perModelFailure: stats.perModelFailure,
    projectedDailyBalls: 28_800,
    projectedDailyAiCallsAtMeasuredCoverage: Math.round(28_800 * aiCoverageRatio),
  };

  if (cfg.outFile) {
    await writeFile(cfg.outFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  await db.close();
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify({ status: 'FAIL', error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
