import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../server/src/config/env.js';
import { createDbPool } from '../../server/src/db/client.js';
import { runMigrations } from '../../server/src/db/migrate.js';
import { BallRepository } from '../../server/src/repositories/ballRepo.js';
import { MatchRepository } from '../../server/src/repositories/matchRepo.js';
import {
  CommentaryService,
  buildFallbackCommentary,
  validateCommentaryOutput,
} from '../../server/src/services/ai/commentary.js';
import { QuotaAwareAiQueue } from '../../server/src/services/ai/queue.js';
import {
  MockAiProvider,
  buildCommentaryProviderEntries,
  buildDefaultQuotaSpecs,
} from '../../server/src/services/ai/provider.js';
import {
  QuotaBudgetTracker,
  classifyBallPriority,
  computeIstWeightedDayFraction,
} from '../../server/src/services/ai/quotaBudget.js';
import { QuotaRepository } from '../../server/src/repositories/quotaRepo.js';
import type { BallEvent } from '../../server/src/types/match.js';

function makeBall(overrides: Partial<BallEvent> = {}): BallEvent {
  return {
    type: 'ball',
    seq: 1,
    matchId: 'demo',
    cycle: 1,
    innings: 1,
    over: 3,
    ballInOver: 4,
    legalBall: true,
    batter: 'Nikhil Sawant',
    nonStriker: 'Omkar Phadke',
    bowler: 'Sujay Shenoy',
    battingTeam: 'Mumbai Mariners',
    runsOffBat: 4,
    extras: { type: null, runs: 0 },
    totalRuns: 4,
    wicket: { isWicket: false, type: null, playerOut: null },
    scoreAfter: { runs: 28, wickets: 1, overs: '2.4', legalBalls: 16, runRate: 10.5 },
    commentary: null,
    commentarySource: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('AI Commentary & Quota Queue', () => {
  it('validates grounded commentary and rejects outcome/situation contradictions', () => {
    const fourBall = makeBall();
    expect(validateCommentaryOutput('Crisp cover drive for four by Nikhil Sawant.', fourBall)).toBe(
      'Crisp cover drive for four by Nikhil Sawant.'
    );
    expect(validateCommentaryOutput('50/2 on the board!', fourBall)).toBeNull();
    expect(validateCommentaryOutput('Wicket! Clean bowled!', fourBall)).toBeNull();
    expect(validateCommentaryOutput('Smashed for a six over midwicket!', fourBall)).toBeNull();

    // Single called a "maximum" or "boundary" must be rejected
    const singleBall = makeBall({
      runsOffBat: 1,
      totalRuns: 1,
      scoreAfter: { runs: 48, wickets: 1, overs: '5.1', legalBalls: 31, runRate: 9.29 },
    });
    expect(validateCommentaryOutput('Sawant hammers it for a maximum!', singleBall)).toBeNull();
    expect(validateCommentaryOutput('Sawant hits a boundary to move to 48/1.', singleBall)).toBeNull();
    expect(validateCommentaryOutput('Mumbai Mariners are reeling at 48/1!', singleBall)).toBeNull();
    expect(validateCommentaryOutput('Sawant pushes into the gap for a quick single. 48/1.', singleBall)).toBe(
      'Sawant pushes into the gap for a quick single. 48/1.'
    );

    // Six called merely "a boundary" (without calling six/maximum) or "four" must be rejected
    const sixBall = makeBall({ runsOffBat: 6, totalRuns: 6 });
    expect(validateCommentaryOutput('Sawant lofts Shenoy to the boundary.', sixBall)).toBeNull();
    expect(validateCommentaryOutput('Sawant launches a massive six over long-on!', sixBall)).toBe(
      'Sawant launches a massive six over long-on!'
    );

    // Wicket at 6 down must not claim the innings has ended
    const midInningsWicket = makeBall({
      runsOffBat: 0,
      totalRuns: 0,
      wicket: { isWicket: true, type: 'run_out', playerOut: 'Pranav Patwardhan' },
      scoreAfter: { runs: 120, wickets: 6, overs: '17.3', legalBalls: 105, runRate: 6.86 },
    });
    expect(
      validateCommentaryOutput(
        "Run-out by Pranav Patwardhan ends Mumbai Mariners' innings at 120/6.",
        midInningsWicket
      )
    ).toBeNull();
    expect(
      validateCommentaryOutput(
        'Direct hit! Pranav Patwardhan is run out at 120/6 (17.3).',
        midInningsWicket
      )
    ).toBe('Direct hit! Pranav Patwardhan is run out at 120/6 (17.3).');

    // Non-wicket mid-innings deliveries must also reject premature innings-end or false-wicket framing
    const midInningsNonWicket = makeBall({
      over: 17,
      ballInOver: 1,
      runsOffBat: 1,
      totalRuns: 1,
      wicket: { isWicket: false, type: null, playerOut: null },
      scoreAfter: { runs: 156, wickets: 6, overs: '16.1', legalBalls: 97, runRate: 9.65 },
    });
    expect(
      validateCommentaryOutput(
        'Tushar Kamath keeps it tight as Mumbai Mariners finish their innings at 156/6.',
        midInningsNonWicket
      )
    ).toBeNull();
    expect(
      validateCommentaryOutput(
        'Sahil Chatterjee strikes immediately as Pritam Naik falls for just one, ending the innings at 156/6.',
        midInningsNonWicket
      )
    ).toBeNull();
    expect(
      validateCommentaryOutput(
        'Pranav pushes a single to long-on, taking Mumbai Mariners to 156/6.',
        midInningsNonWicket
      )
    ).toBe('Pranav pushes a single to long-on, taking Mumbai Mariners to 156/6.');

    // Strike-change accuracy & idiomatic over phrasing
    const midOverSingle = makeBall({
      over: 12,
      ballInOver: 4,
      legalBall: true,
      runsOffBat: 1,
      totalRuns: 1,
      wicket: { isWicket: false, type: null, playerOut: null },
      scoreAfter: { runs: 74, wickets: 3, overs: '11.4', legalBalls: 70, runRate: 6.34 },
    });
    expect(
      validateCommentaryOutput(
        'Kunal keeps the strike with a quick single to deep midwicket.',
        midOverSingle
      )
    ).toBeNull();
    expect(
      validateCommentaryOutput(
        'Bowler concedes one from the 11.4 over cleanly.',
        midOverSingle
      )
    ).toBeNull();
    expect(
      validateCommentaryOutput(
        'Sawant pushes a tidy single and rotates the strike at 74/3.',
        midOverSingle
      )
    ).toBe('Sawant pushes a tidy single and rotates the strike at 74/3.');

    // Reject ellipsis, trailing verb fragments, or overly short truncated fragments
    expect(
      validateCommentaryOutput(
        'Sujay Shenoy bowls a sharp delivery as Bengaluru Blazers move...',
        midOverSingle
      )
    ).toBeNull();
    expect(
      validateCommentaryOutput(
        'Sujay Shenoy bowls a sharp delivery as Bengaluru Blazers move.',
        midOverSingle
      )
    ).toBeNull();
    expect(
      validateCommentaryOutput(
        'Bengaluru Blazers progress.',
        midOverSingle
      )
    ).toBeNull();
    expect(
      validateCommentaryOutput(
        'Good progress…',
        midOverSingle
      )
    ).toBeNull();

    // Last ball of over (x.6): 1 run keeps strike for the next over; dot swaps strike
    const overEndSingle = makeBall({
      over: 6,
      ballInOver: 6,
      legalBall: true,
      runsOffBat: 1,
      totalRuns: 1,
      wicket: { isWicket: false, type: null, playerOut: null },
      scoreAfter: { runs: 57, wickets: 1, overs: '6.0', legalBalls: 36, runRate: 9.5 },
    });
    expect(
      validateCommentaryOutput(
        'Sawant keeps the strike with a smart single off the final ball of the over.',
        overEndSingle
      )
    ).toBe('Sawant keeps the strike with a smart single off the final ball of the over.');
  });

  it('produces honest deterministic fallback commentary', () => {
    const text = buildFallbackCommentary(makeBall());
    expect(text).toContain('FOUR!');
    expect(text).toContain('28/1 (2.4)');
  });

  it('rotates models on 429 rate-limit and persists ai vs fallback accurately', async () => {
    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    const calledModels: string[] = [];
    const provider = new MockAiProvider(async (req) => {
      calledModels.push(req.model);
      if (req.model === 'gemma-4-31b-it') {
        throw new Error('429 RESOURCE_EXHAUSTED quota exceeded');
      }
      return 'Driven through extra cover to the fence for four!';
    });

    const service = new CommentaryService(provider, ballRepo, null, {
      models: ['gemma-4-31b-it', 'gemma-4-26b-a4b-it'],
      maxRpm: 600,
      concurrency: 1,
      timeoutMs: 1000,
    });

    const persisted = await ballRepo.appendBallAtomic({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 1,
      ballInOver: 1,
      legalBall: true,
      batter: 'Nikhil Sawant',
      nonStriker: 'Omkar Phadke',
      bowler: 'Sujay Shenoy',
      battingTeam: 'Mumbai Mariners',
      runsOffBat: 4,
      extrasType: null,
      extrasRuns: 0,
      totalRuns: 4,
      isWicket: false,
      wicketType: null,
      playerOut: null,
      scoreRuns: 4,
      scoreWickets: 0,
      scoreLegalBalls: 1,
      nextMatchStatus: 'live',
      nextTarget: null,
    });

    service.enqueueForBall(persisted);
    await new Promise((r) => setTimeout(r, 250));
    await service.stop();

    const res = await ballRepo.getBallsSince('demo', 0);
    expect(calledModels).toContain('gemma-4-31b-it');
    expect(calledModels).toContain('gemma-4-26b-a4b-it');
    expect(res.balls[0]?.commentarySource).toBe('ai');
    expect(res.balls[0]?.commentary).toContain('four');

    await db.close();
  });

  it('falls back cleanly when provider fails or times out', async () => {
    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    const provider = new MockAiProvider(async () => {
      await new Promise((r) => setTimeout(r, 400));
      return 'Too slow';
    });

    const service = new CommentaryService(provider, ballRepo, null, {
      models: ['gemma-4-26b-a4b-it'],
      maxRpm: 600,
      concurrency: 1,
      timeoutMs: 80,
      circuitOpenThreshold: 5,
    });

    const persisted = await ballRepo.appendBallAtomic({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 1,
      ballInOver: 1,
      legalBall: true,
      batter: 'Nikhil Sawant',
      nonStriker: 'Omkar Phadke',
      bowler: 'Sujay Shenoy',
      battingTeam: 'Mumbai Mariners',
      runsOffBat: 6,
      extrasType: null,
      extrasRuns: 0,
      totalRuns: 6,
      isWicket: false,
      wicketType: null,
      playerOut: null,
      scoreRuns: 6,
      scoreWickets: 0,
      scoreLegalBalls: 1,
      nextMatchStatus: 'live',
      nextTarget: null,
    });

    service.enqueueForBall(persisted);
    await new Promise((r) => setTimeout(r, 350));
    await service.stop();

    const res = await ballRepo.getBallsSince('demo', 0);
    expect(res.balls[0]?.commentarySource).toBe('fallback');
    expect(res.balls[0]?.commentary).toContain('SIX!');
    await db.close();
  });

  it('triggers OmniRoute circuit breaker on repeated dead-model failures and recovers via half-open probe', async () => {
    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    let deadCalls = 0;
    let deadShouldRecover = false;
    const provider = new MockAiProvider(async (req) => {
      if (req.model === 'dead-model') {
        deadCalls += 1;
        if (!deadShouldRecover) {
          throw new Error('503 UNAVAILABLE');
        }
        return 'Recovered after half-open probe, punched through covers for four!';
      }
      return 'Lofted straight down the ground for six!';
    });

    const service = new CommentaryService(provider, ballRepo, null, {
      providers: [
        { provider, models: ['dead-model'], maxRpm: 600, timeoutMs: 1000 },
      ],
      concurrency: 1,
      retryBackoffMs: 15,
      transientCooldownsMs: [0, 0, 0],
      circuitOpenThreshold: 3,
      circuitBackoffsMs: [40, 80],
    });

    const addBall = (seq: number) =>
      ballRepo.appendBallAtomic({
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: 1,
        ballInOver: seq,
        legalBall: true,
        batter: 'Nikhil Sawant',
        nonStriker: 'Omkar Phadke',
        bowler: 'Sujay Shenoy',
        battingTeam: 'Mumbai Mariners',
        runsOffBat: 4,
        extrasType: null,
        extrasRuns: 0,
        totalRuns: 4,
        isWicket: false,
        wicketType: null,
        playerOut: null,
        scoreRuns: seq * 4,
        scoreWickets: 0,
        scoreLegalBalls: seq,
        nextMatchStatus: 'live',
        nextTarget: null,
      });

    // Trip threshold (3 failures) via 3 sequential fallback balls
    for (let s = 1; s <= 3; s++) {
      const b = await addBall(s);
      service.enqueueForBall(b);
      await service.queue.waitForIdle(2_000);
    }

    expect(service.queue.router.getSnapshot().models[0]?.state).toBe('circuit_open');
    const callsAtOpen = deadCalls;

    // Next ball while circuit_open must skip model immediately without hammering it
    const skippedBall = await addBall(4);
    service.enqueueForBall(skippedBall);
    await service.queue.waitForIdle(2_000);
    expect(deadCalls).toBe(callsAtOpen);

    // Wait past backoff -> half_open single probe succeeds and recovers to healthy
    deadShouldRecover = true;
    await new Promise((r) => setTimeout(r, 60));
    const recoveredBall = await addBall(5);
    service.enqueueForBall(recoveredBall);
    await service.queue.waitForIdle(2_000);
    await service.stop();

    const res = await ballRepo.getBallsSince('demo', 0);
    expect(res.balls[4]?.commentarySource).toBe('ai');
    expect(service.queue.router.getSnapshot().models[0]?.state).toBe('healthy');
    await db.close();
  });

  it('activates OpenRouter :free pool when OPENROUTER_API_KEY is set, enforces shared account daily cap, excludes reserve & 31b, and runs parallel racing cleanly', async () => {
    const withoutOpenRouter = buildCommentaryProviderEntries(
      loadEnv({
        AI_COMMENTARY_PROVIDER: 'gemini',
        AI_COMMENTARY_MODELS: undefined,
        AI_FLASH_COMMENTARY_MODELS: undefined,
        GEMINI_API_KEY: 'gm_test',
        GROQ_API_KEY: '',
        OPENROUTER_API_KEY: '',
      })
    );
    expect(withoutOpenRouter.map((e) => e.provider.name)).toEqual(['gemini', 'gemini-flash']);
    expect(withoutOpenRouter[0]?.models).toEqual(['gemma-4-26b-a4b-it']);
    expect(withoutOpenRouter[1]?.models).toEqual(['gemini-3.5-flash-lite', 'gemini-3-flash-preview']);

    const withAll = buildCommentaryProviderEntries(
      loadEnv({
        AI_COMMENTARY_PROVIDER: 'gemini',
        AI_COMMENTARY_MODELS: undefined,
        AI_FLASH_COMMENTARY_MODELS: undefined,
        GEMINI_API_KEY: 'gm_test',
        GROQ_API_KEY: 'gsk_test',
        OPENROUTER_API_KEY: 'or_test',
      })
    );
    expect(withAll.map((e) => e.provider.name)).toEqual(['gemini', 'gemini-flash', 'groq', 'openrouter']);
    const specsWithOr = buildDefaultQuotaSpecs(
      loadEnv({
        GEMINI_API_KEY: 'gm_test',
        GROQ_API_KEY: 'gsk_test',
        OPENROUTER_API_KEY: 'or_test',
        AI_ASK_MODEL: 'gemini-3.1-flash-lite',
      })
    );
    expect(specsWithOr.some((s) => s.model === 'gemini-3.1-flash-lite')).toBe(false);
    expect(specsWithOr.find((s) => s.provider === 'openrouter')?.sharedProviderDailyCap).toBe(40);
    expect(specsWithOr.find((s) => s.provider === 'openrouter')?.allowedPriorities).toBe('high_only');

    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    let slowAborted = false;
    const slowGemini = new MockAiProvider(async (req) => {
      return await new Promise<string>((resolve, reject) => {
        const t = setTimeout(() => resolve('Slow Gemma boundary line'), 400);
        if (req.signal) {
          req.signal.addEventListener(
            'abort',
            () => {
              slowAborted = true;
              clearTimeout(t);
              reject(new Error('aborted'));
            },
            { once: true }
          );
        }
      });
    }, 'gemini');

    const failFlash = new MockAiProvider(async () => {
      throw new Error('503 UNAVAILABLE');
    }, 'gemini-flash');

    const fastOpenRouter = new MockAiProvider(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return 'Crushed cleanly through extra cover for four by Nikhil Sawant!';
    }, 'openrouter');

    const service = new CommentaryService(slowGemini, ballRepo, null, {
      providers: [
        { provider: slowGemini, models: ['gemma-4-26b-a4b-it'], maxRpm: 600, timeoutMs: 1000 },
        { provider: failFlash, models: ['gemini-3.5-flash-lite'], maxRpm: 600, timeoutMs: 1000 },
        {
          provider: fastOpenRouter,
          models: ['nvidia/nemotron-3.5-lightning:free'],
          maxRpm: 600,
          timeoutMs: 1000,
        },
      ],
      concurrency: 1,
      retryBackoffMs: 10,
    });

    const keyBall = await ballRepo.appendBallAtomic({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 1,
      ballInOver: 1,
      legalBall: true,
      batter: 'Nikhil Sawant',
      nonStriker: 'Omkar Phadke',
      bowler: 'Sujay Shenoy',
      battingTeam: 'Mumbai Mariners',
      runsOffBat: 4,
      extrasType: null,
      extrasRuns: 0,
      totalRuns: 4,
      isWicket: false,
      wicketType: null,
      playerOut: null,
      scoreRuns: 4,
      scoreWickets: 0,
      scoreLegalBalls: 1,
      nextMatchStatus: 'live',
      nextTarget: null,
    });

    service.enqueueForBall(keyBall);
    await service.queue.waitForIdle(2_000);
    await service.stop();

    const { balls } = await ballRepo.getBallsSince('demo', 0);
    expect(balls).toHaveLength(1);
    expect(balls[0]?.commentarySource).toBe('ai');
    expect(balls[0]?.commentaryProvider).toBe('openrouter');
    expect(balls[0]?.commentaryModel).toBe('nvidia/nemotron-3.5-lightning:free');
    expect(slowAborted).toBe(true);
    expect(service.getHealthSnapshot().recentWindow.keyAiPct).toBe(100);

    // Routine balls race 2 healthy pools when surplus budget exists, or drop to 1 when tight;
    // OpenRouter's sharedProviderDailyCap locks across ALL :free models once account daily budget hits cap
    const sharedTracker = new QuotaBudgetTracker([
      { provider: 'gemini', model: 'gemma-4-26b-a4b-it', dailyLimit: 14_000, pacingMode: 'unpaced', allowedPriorities: 'all' },
      { provider: 'gemini-flash', model: 'gemini-3.5-flash-lite', dailyLimit: 400, pacingMode: 'utc_day_cumulative', hourlyCap: 4, minDailyBuffer: 4, allowedPriorities: 'all', allowRoutineSurplus: true },
      { provider: 'openrouter', model: 'nvidia/nemotron-3.5-lightning:free', dailyLimit: 2, sharedProviderDailyCap: 2, sharedProviderHourlyCap: 2, pacingMode: 'utc_day_cumulative', hourlyCap: 2, minDailyBuffer: 2, allowedPriorities: 'high_only' },
      { provider: 'openrouter', model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', dailyLimit: 2, sharedProviderDailyCap: 2, sharedProviderHourlyCap: 2, pacingMode: 'utc_day_cumulative', hourlyCap: 2, minDailyBuffer: 2, allowedPriorities: 'high_only' },
    ]);
    const tightRouter = new QuotaAwareAiQueue({
      providerPools: [
        { providerName: 'gemini', models: ['gemma-4-26b-a4b-it'], maxRpm: 600 },
        { providerName: 'gemini-flash', models: ['gemini-3.5-flash-lite'], maxRpm: 600 },
        { providerName: 'openrouter', models: ['nvidia/nemotron-3.5-lightning:free', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free'], maxRpm: 600 },
      ],
      concurrency: 1,
      budgetTracker: sharedTracker,
    }).router;
    const nowNoonUtc = Date.UTC(2026, 11, 25, 12, 0, 0);
    expect(tightRouter.selectRaceCandidates('normal', nowNoonUtc).length).toBe(2);
    expect(tightRouter.selectRaceCandidates('high', nowNoonUtc).length).toBe(3);

    // Exhaust routine hourly threshold -> routine drops to single-call while Key Moments stay 3
    sharedTracker.recordAttemptStart('gemini-flash', 'gemini-3.5-flash-lite', 'commentary', nowNoonUtc);
    sharedTracker.recordAttemptStart('gemini-flash', 'gemini-3.5-flash-lite', 'commentary', nowNoonUtc);
    expect(tightRouter.selectRaceCandidates('normal', nowNoonUtc).map((c) => c.providerName)).toEqual(['gemini']);

    // Exhaust OpenRouter shared 2-call cap across first model -> BOTH OpenRouter models stop cleanly
    sharedTracker.recordAttemptStart('openrouter', 'nvidia/nemotron-3.5-lightning:free', 'commentary', nowNoonUtc);
    sharedTracker.recordAttemptStart('openrouter', 'nvidia/nemotron-3.5-lightning:free', 'commentary', nowNoonUtc);
    expect(sharedTracker.canAttempt('openrouter', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', 'high', nowNoonUtc)).toBe(false);

    await db.close();
  });

  it('enforces daily quota budgets, protects reserve models, spreads evenly across Groq, and skips scarce failover for routine balls', async () => {
    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    const quotaRepo = new QuotaRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    expect(classifyBallPriority(makeBall({ runsOffBat: 4, totalRuns: 4 }))).toBe('high');
    expect(classifyBallPriority(makeBall({ wicket: { isWicket: true, type: 'bowled', playerOut: 'A' }, runsOffBat: 0, totalRuns: 0 }))).toBe('high');
    expect(classifyBallPriority(makeBall({ ballInOver: 6, runsOffBat: 0, totalRuns: 0 }))).toBe('high');
    expect(classifyBallPriority(makeBall({ ballInOver: 2, runsOffBat: 1, totalRuns: 1 }))).toBe('normal');

    const tracker = new QuotaBudgetTracker(
      [
        { provider: 'gemini', model: 'gemma-4-26b-a4b-it', dailyLimit: 100, pacingMode: 'unpaced', allowedPriorities: 'all' },
        { provider: 'groq', model: 'qwen/qwen3.8-27b', dailyLimit: 90, pacingMode: 'utc_day_cumulative', hourlyCap: 4, minDailyBuffer: 4, allowedPriorities: 'high_only' },
        { provider: 'groq', model: 'allam-2-7b', dailyLimit: 90, pacingMode: 'utc_day_cumulative', hourlyCap: 4, minDailyBuffer: 4, allowedPriorities: 'high_only' },
      ],
      quotaRepo
    );
    await tracker.hydrateFromDb();

    const geminiFail = new MockAiProvider(async () => {
      throw new Error('503 UNAVAILABLE');
    }, 'gemini');
    const groqCalls: string[] = [];
    const groqOk = new MockAiProvider(async (req) => {
      groqCalls.push(req.model);
      return 'Crushed through cover for four!';
    }, 'groq');

    const service = new CommentaryService(geminiFail, ballRepo, null, {
      providers: [
        { provider: geminiFail, models: ['gemma-4-26b-a4b-it'], maxRpm: 600, timeoutMs: 1000, spreadLoadEvenly: false },
        { provider: groqOk, models: ['qwen/qwen3.8-27b', 'allam-2-7b'], maxRpm: 600, timeoutMs: 1000, spreadLoadEvenly: true },
      ],
      budgetTracker: tracker,
      concurrency: 1,
      retryBackoffMs: 10,
    });

    const addDelivery = (seq: number, runs: number, ballInOver: number) =>
      ballRepo.appendBallAtomic({
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: 1,
        ballInOver,
        legalBall: true,
        batter: 'Nikhil Sawant',
        nonStriker: 'Omkar Phadke',
        bowler: 'Sujay Shenoy',
        battingTeam: 'Mumbai Mariners',
        runsOffBat: runs,
        extrasType: null,
        extrasRuns: 0,
        totalRuns: runs,
        isWicket: false,
        wicketType: null,
        playerOut: null,
        scoreRuns: seq * 2,
        scoreWickets: 0,
        scoreLegalBalls: seq,
        nextMatchStatus: 'live',
        nextTarget: null,
      });

    // Routine ball (1 run on 1.2): Pool 1 fails -> Groq high_only must NOT be consumed
    const routineBall = await addDelivery(1, 1, 2);
    service.enqueueForBall(routineBall);
    await service.queue.waitForIdle(2_000);

    // Key boundary balls (4 runs on 1.3 and 1.4): Pool 1 fails -> spread across both Groq models
    const keyBall1 = await addDelivery(2, 4, 3);
    service.enqueueForBall(keyBall1);
    await service.queue.waitForIdle(2_000);

    const keyBall2 = await addDelivery(3, 4, 4);
    service.enqueueForBall(keyBall2);
    await service.queue.waitForIdle(2_000);
    await service.stop();

    const { balls } = await ballRepo.getBallsSince('demo', 0);
    expect(balls[0]?.commentarySource).toBe('fallback');
    expect(balls[1]?.commentarySource).toBe('ai');
    expect(balls[1]?.commentaryProvider).toBe('groq');
    expect(balls[2]?.commentarySource).toBe('ai');
    expect(balls[2]?.commentaryProvider).toBe('groq');
    expect(groqCalls.length).toBeGreaterThanOrEqual(2);

    // Verify DB durability across restarts
    await new Promise((r) => setTimeout(r, 50));
    const rehydrated = new QuotaBudgetTracker(
      [
        { provider: 'groq', model: 'qwen/qwen3.8-27b', dailyLimit: 90, pacingMode: 'utc_day_cumulative', hourlyCap: 4, minDailyBuffer: 4, allowedPriorities: 'high_only' },
        { provider: 'groq', model: 'allam-2-7b', dailyLimit: 90, pacingMode: 'utc_day_cumulative', hourlyCap: 4, minDailyBuffer: 4, allowedPriorities: 'high_only' },
      ],
      quotaRepo
    );
    await rehydrated.hydrateFromDb();
    expect(rehydrated.getTodayAttempts('groq', 'qwen/qwen3.8-27b')).toBe(1);
    expect(rehydrated.getTodayAttempts('groq', 'allam-2-7b')).toBe(1);

    await db.close();
  });

  it('unlocks healthy Flash/OpenRouter failover on Key Moments during Gemma circuit_open even after hourly corace cap, and does not open circuit on validation misses', async () => {
    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    // Exact production audit reproduction:
    // - 17:38 UTC (cumulativeAllowed = ceil(400 * 1058/1440) = 294)
    // - Flash-Lite has 221 attempts today (179 remaining) and already hit baseHourlyCap=25 this hour
    // - OpenRouter has 30 used (10 remaining) and already hit sharedHourlyCap=3 this hour
    // - Groq is dailyExhausted
    // - Gemma 26B starts failing with 503 UNAVAILABLE (circuit_open)
    const now1738Utc = Date.UTC(2026, 11, 25, 17, 38, 0);
    const tracker = new QuotaBudgetTracker([
      { provider: 'gemini', model: 'gemma-4-26b-a4b-it', dailyLimit: 14_000, pacingMode: 'unpaced', allowedPriorities: 'all' },
      { provider: 'gemini-flash', model: 'gemini-3.5-flash-lite', dailyLimit: 400, pacingMode: 'utc_day_cumulative', hourlyCap: 25, minDailyBuffer: 10, allowedPriorities: 'high_only' },
      { provider: 'openrouter', model: 'nvidia/nemotron-3.5-lightning:free', dailyLimit: 40, sharedProviderDailyCap: 40, sharedProviderHourlyCap: 3, pacingMode: 'utc_day_cumulative', hourlyCap: 3, minDailyBuffer: 4, allowedPriorities: 'high_only' },
    ]);

    for (let i = 0; i < 196; i++) {
      tracker.recordAttemptStart('gemini-flash', 'gemini-3.5-flash-lite', 'commentary', Date.UTC(2026, 11, 25, 16, 0, 0));
    }
    for (let i = 0; i < 25; i++) {
      tracker.recordAttemptStart('gemini-flash', 'gemini-3.5-flash-lite', 'commentary', now1738Utc);
    }
    for (let i = 0; i < 22; i++) {
      tracker.recordAttemptStart('openrouter', 'nvidia/nemotron-3.5-lightning:free', 'commentary', Date.UTC(2026, 11, 25, 16, 0, 0));
    }
    for (let i = 0; i < 3; i++) {
      tracker.recordAttemptStart('openrouter', 'nvidia/nemotron-3.5-lightning:free', 'commentary', now1738Utc);
    }

    // While Gemma is healthy: corace respects smooth intra-hour slicing (blocked after 25 / 3)
    expect(tracker.canAttempt('gemini-flash', 'gemini-3.5-flash-lite', 'high', now1738Utc, 'corace')).toBe(false);
    expect(tracker.canAttempt('openrouter', 'nvidia/nemotron-3.5-lightning:free', 'high', now1738Utc, 'corace')).toBe(false);
    // In failover mode (Gemma unavailable/failed): accrued UTC headroom unlocks cleanly!
    expect(tracker.canAttempt('gemini-flash', 'gemini-3.5-flash-lite', 'high', now1738Utc, 'failover')).toBe(true);
    expect(tracker.canAttempt('openrouter', 'nvidia/nemotron-3.5-lightning:free', 'high', now1738Utc, 'failover')).toBe(true);

    // Next: verify CommentaryService serves Key Moments cleanly when Gemma returns 503 even with prior hour quota usage
    const failingGemma = new MockAiProvider(async () => {
      throw new Error('503 UNAVAILABLE high demand');
    }, 'gemini');
    const healthyFlash = new MockAiProvider(async () => {
      return 'Crushed cleanly over extra cover for a sparkling four by Nikhil Sawant!';
    }, 'gemini-flash');

    const service = new CommentaryService(failingGemma, ballRepo, null, {
      providers: [
        { provider: failingGemma, models: ['gemma-4-26b-a4b-it'], maxRpm: 600, timeoutMs: 1000 },
        { provider: healthyFlash, models: ['gemini-3.5-flash-lite'], maxRpm: 600, timeoutMs: 1000 },
      ],
      budgetTracker: tracker,
      concurrency: 1,
      retryBackoffMs: 5,
      circuitOpenThreshold: 3,
      circuitBackoffsMs: [10_000, 20_000],
    });

    for (let s = 1; s <= 4; s++) {
      const b = await ballRepo.appendBallAtomic({
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: 1,
        ballInOver: s,
        legalBall: true,
        batter: 'Nikhil Sawant',
        nonStriker: 'Omkar Phadke',
        bowler: 'Sujay Shenoy',
        battingTeam: 'Mumbai Mariners',
        runsOffBat: 4,
        extrasType: null,
        extrasRuns: 0,
        totalRuns: 4,
        isWicket: false,
        wicketType: null,
        playerOut: null,
        scoreRuns: s * 4,
        scoreWickets: 0,
        scoreLegalBalls: s,
        nextMatchStatus: 'live',
        nextTarget: null,
      });
      service.enqueueForBall(b);
      await service.queue.waitForIdle(2_000);
    }

    // Also verify validation rejections do NOT trip circuit_open on healthy upstream models
    for (let r = 0; r < 6; r++) {
      service.queue.router.recordFailure(
        'gemini',
        'gemma-4-26b-a4b-it',
        new Error('Generated commentary failed factual validation')
      );
    }
    const gemmaSnap = service.queue.router
      .getSnapshot()
      .models.find((m) => m.model === 'gemma-4-26b-a4b-it');
    expect(gemmaSnap?.state).not.toBe('circuit_open');

    await service.stop();
    const res = await ballRepo.getBallsSince('demo', 0);
    expect(res.balls.every((b) => b.commentarySource === 'ai' && b.commentaryModel === 'gemini-3.5-flash-lite')).toBe(true);
    await db.close();
  });

  it('weights quota toward IST evaluator hours (08:00-23:00 IST) and recovers Gemini Flash caps after 08:00 UTC PST reset instead of locking dailyLimit=7', async () => {
    // 07:41 IST = 02:11 UTC -> inside pre-waking 00:00-02:30 UTC band (<5% spent overnight)
    const morningPreWake = Date.UTC(2026, 11, 26, 2, 11, 0);
    // 10:00 IST = 04:30 UTC -> waking IST band (~17% allowance, ramping fast through 23:00 IST)
    const ist10am = Date.UTC(2026, 11, 26, 4, 30, 0);
    // 20:00 IST = 14:30 UTC -> ~77% of daily budget unlocked for evaluator hours (not 60% linear)
    const ist8pm = Date.UTC(2026, 11, 26, 14, 30, 0);
    expect(computeIstWeightedDayFraction(morningPreWake)).toBeLessThan(0.05);
    expect(computeIstWeightedDayFraction(ist10am)).toBeGreaterThan(0.16);
    expect(computeIstWeightedDayFraction(ist8pm)).toBeGreaterThan(0.75);

    const tracker = new QuotaBudgetTracker([
      {
        provider: 'gemini-flash',
        model: 'gemini-3.5-flash-lite',
        dailyLimit: 400,
        pacingMode: 'utc_day_cumulative',
        hourlyCap: 25,
        minDailyBuffer: 10,
        allowedPriorities: 'high_only',
      },
      {
        provider: 'openrouter',
        model: 'nvidia/nemotron-3.5-lightning:free',
        dailyLimit: 40,
        sharedProviderDailyCap: 40,
        sharedProviderHourlyCap: 3,
        pacingMode: 'utc_day_cumulative',
        hourlyCap: 3,
        minDailyBuffer: 4,
        allowedPriorities: 'high_only',
      },
    ]);
    const router = new QuotaAwareAiQueue({
      providerPools: [
        { providerName: 'gemini-flash', models: ['gemini-3.5-flash-lite'], maxRpm: 600 },
        { providerName: 'openrouter', models: ['nvidia/nemotron-3.5-lightning:free'], maxRpm: 600 },
      ],
      concurrency: 1,
      budgetTracker: tracker,
    }).router;

    // Reproduce 00:05 UTC (05:35 IST) PST-carryover 429 RPD_EXHAUSTED after just 7 attempts:
    const pstCarryoverAt = Date.UTC(2026, 11, 26, 0, 5, 0);
    for (let i = 0; i < 7; i++) {
      tracker.recordAttemptStart('gemini-flash', 'gemini-3.5-flash-lite', 'commentary', pstCarryoverAt);
    }
    router.recordFailure(
      'gemini-flash',
      'gemini-3.5-flash-lite',
      new Error('429 RPD_EXHAUSTED RETRY_AFTER_MS=28500000 PerDay'),
      pstCarryoverAt
    );

    // Must pause until PST reset (~08:00 UTC) WITHOUT destroying dailyLimit down to 7
    const pausedSnap = tracker.getSnapshot(Date.UTC(2026, 11, 26, 2, 11, 0)).models[0]!;
    expect(pausedSnap.dailyLimit).toBe(400);
    expect(pausedSnap.dailyExhausted).toBe(true);

    // After PST reset (~08:01 UTC = 13:31 IST -> past 28530s retryTarget): recovers cleanly with remaining 393
    const afterPstReset = pstCarryoverAt + 28_600_000;
    const recoveredSnap = tracker.getSnapshot(afterPstReset).models[0]!;
    expect(recoveredSnap.dailyExhausted).toBe(false);
    expect(recoveredSnap.dailyLimit).toBe(400);
    expect(tracker.canAttempt('gemini-flash', 'gemini-3.5-flash-lite', 'high', afterPstReset, 'failover')).toBe(true);
    expect(router.getSnapshot(afterPstReset).models[0]?.state).toBe('half_open');
    router.recordSuccess('gemini-flash', 'gemini-3.5-flash-lite', 300);
    expect(router.getSnapshot(afterPstReset).models[0]?.state).toBe('healthy');
  });

  it('recovers PST flash-lite cleanly across 08:00 UTC after 108 pre-reset carryover attempts, preserves Groq rolling 20m recovery, protects 20:00-22:00 IST + walkthrough reserves, and avoids burning scarce pools alongside healthy Gemma', async () => {
    const specs = buildDefaultQuotaSpecs(
      loadEnv({
        AI_COMMENTARY_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'gm_test',
        GROQ_API_KEY: 'gsk_test',
        OPENROUTER_API_KEY: 'or_test',
      })
    );
    const tracker = new QuotaBudgetTracker(specs);
    const router = new QuotaAwareAiQueue({
      providerPools: [
        { providerName: 'gemini', models: ['gemma-4-26b-a4b-it'], maxRpm: 600 },
        { providerName: 'gemini-flash', models: ['gemini-3.5-flash-lite', 'gemini-3-flash-preview'], maxRpm: 600 },
        { providerName: 'groq', models: ['qwen/qwen3.8-27b'], maxRpm: 600 },
        { providerName: 'openrouter', models: ['nvidia/nemotron-3.5-lightning:free'], maxRpm: 600 },
      ],
      concurrency: 1,
      budgetTracker: tracker,
    }).router;

    // 1. Reproduce 108 Flash-Lite attempts before 08:00 UTC (11:30 IST = 06:00 UTC) + carryover 429 RPD_EXHAUSTED
    const beforeResetUtc = Date.UTC(2026, 11, 27, 6, 0, 0);
    for (let i = 0; i < 108; i++) {
      tracker.recordAttemptStart('gemini-flash', 'gemini-3.5-flash-lite', 'commentary', beforeResetUtc);
    }
    router.recordFailure(
      'gemini-flash',
      'gemini-3.5-flash-lite',
      new Error('429 RPD_EXHAUSTED RETRY_AFTER_MS=7500000 PerDay'),
      beforeResetUtc
    );

    // After 08:00 UTC PST rollover (14:55 IST = 09:25 UTC): Flash-Lite MUST reset to 0 attempts on dailyLimit 400 (not stuck at 108/108!)
    const afterPstResetUtc = Date.UTC(2026, 11, 27, 9, 25, 0);
    const flashLiteSnap = tracker
      .getSnapshot(afterPstResetUtc)
      .models.find((m) => m.model === 'gemini-3.5-flash-lite')!;
    expect(flashLiteSnap.dailyLimit).toBe(400);
    expect(flashLiteSnap.attempts).toBe(0);
    expect(flashLiteSnap.pacingMode).toBe('pst_ist_weighted');
    expect(tracker.canAttempt('gemini-flash', 'gemini-3.5-flash-lite', 'high', afterPstResetUtc, 'failover')).toBe(true);

    // 2. Groq rolling 24h 429 recovers in ~20 minutes without shrinking 80 -> 30 or locking out for 14h
    for (let i = 0; i < 30; i++) {
      tracker.recordAttemptStart('groq', 'qwen/qwen3.8-27b', 'commentary', afterPstResetUtc);
    }
    router.recordFailure('groq', 'qwen/qwen3.8-27b', new Error('429 RPD_EXHAUSTED'), afterPstResetUtc);
    const groqPaused = router.getSnapshot(afterPstResetUtc).models.find((m) => m.model === 'qwen/qwen3.8-27b')!;
    expect(groqPaused.dailyLimit).toBe(80);
    expect(groqPaused.cooldownRemainingMs).toBeLessThanOrEqual(21 * 60_000);
    const groqAfter21m = afterPstResetUtc + 21 * 60_000;
    const groqRecovered = router.getSnapshot(groqAfter21m).models.find((m) => m.model === 'qwen/qwen3.8-27b')!;
    expect(groqRecovered.dailyExhausted).toBe(false);
    expect(groqRecovered.state).toBe('half_open');

    // 3. Protect remaining OpenRouter (18 used / 22 left) and Flash Preview (10 used / 6 left) ahead of 20:00 IST & 22:00 IST walkthrough
    for (let i = 0; i < 18; i++) {
      tracker.recordAttemptStart('openrouter', 'nvidia/nemotron-3.5-lightning:free', 'commentary', Date.UTC(2026, 11, 27, 7, 0, 0));
    }
    for (let i = 0; i < 10; i++) {
      tracker.recordAttemptStart('gemini-flash', 'gemini-3-flash-preview', 'commentary', afterPstResetUtc);
    }
    // Flash Preview stays 100% preserved before 20:00 IST (14:30 UTC), unlocks up to 4 during 20:00-22:00 IST, keeps 2 for 22:00+ IST
    expect(tracker.canAttempt('gemini-flash', 'gemini-3-flash-preview', 'high', afterPstResetUtc, 'failover')).toBe(false);
    const at2015Ist = Date.UTC(2026, 11, 27, 14, 45, 0);
    const at2115Ist = Date.UTC(2026, 11, 27, 15, 45, 0);
    const at2215Ist = Date.UTC(2026, 11, 27, 16, 45, 0);
    expect(tracker.canAttempt('gemini-flash', 'gemini-3-flash-preview', 'high', at2015Ist, 'failover')).toBe(true);
    tracker.recordAttemptStart('gemini-flash', 'gemini-3-flash-preview', 'commentary', at2015Ist);
    tracker.recordAttemptStart('gemini-flash', 'gemini-3-flash-preview', 'commentary', at2015Ist);
    expect(tracker.canAttempt('gemini-flash', 'gemini-3-flash-preview', 'high', at2015Ist, 'failover')).toBe(false);
    tracker.recordAttemptStart('gemini-flash', 'gemini-3-flash-preview', 'commentary', at2115Ist);
    tracker.recordAttemptStart('gemini-flash', 'gemini-3-flash-preview', 'commentary', at2115Ist);
    expect(tracker.canAttempt('gemini-flash', 'gemini-3-flash-preview', 'high', at2115Ist, 'failover')).toBe(false);
    expect(tracker.canAttempt('gemini-flash', 'gemini-3-flash-preview', 'high', at2215Ist, 'failover')).toBe(true);

    // OpenRouter keeps >= 6 walkthrough calls past 22:00 IST even after 20:00-22:00 IST bursts
    for (let i = 0; i < 16; i++) {
      tracker.recordAttemptStart('openrouter', 'nvidia/nemotron-3.5-lightning:free', 'commentary', at2015Ist);
    }
    expect(tracker.canAttempt('openrouter', 'nvidia/nemotron-3.5-lightning:free', 'high', at2115Ist, 'failover')).toBe(false);
    expect(tracker.canAttempt('openrouter', 'nvidia/nemotron-3.5-lightning:free', 'high', at2215Ist, 'failover')).toBe(true);

    // 4. Unpaced Gemma uses short <=12s backoff (never 90s blackout) and budgeted queue skips scarce calls whenever Gemma wins
    for (let f = 0; f < 3; f++) {
      router.recordFailure('gemini', 'gemma-4-26b-a4b-it', new Error('503 UNAVAILABLE'), afterPstResetUtc);
    }
    const gemmaPaused = router.getSnapshot(afterPstResetUtc).models.find((m) => m.model === 'gemma-4-26b-a4b-it')!;
    expect(gemmaPaused.state).toBe('circuit_open');
    expect(gemmaPaused.cooldownRemainingMs).toBeLessThanOrEqual(12_000);

    let flashCalls = 0;
    const gemmaSlowWin = new MockAiProvider(async () => {
      await new Promise((r) => setTimeout(r, 35));
      return 'Crushed through cover for a cracking four by Nikhil Sawant!';
    }, 'gemini');
    const flashCounter = new MockAiProvider(async () => {
      flashCalls += 1;
      return 'Punched past point for four!';
    }, 'gemini-flash');

    const db = createDbPool({ resolvedDbDriver: 'pglite', DATABASE_URL: undefined, PGLITE_DATA_DIR: 'memory' });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    const seqBudget = new QuotaBudgetTracker([
      { provider: 'gemini', model: 'gemma-4-26b-a4b-it', dailyLimit: 14_000, pacingMode: 'unpaced', allowedPriorities: 'all' },
      { provider: 'gemini-flash', model: 'gemini-3.5-flash-lite', dailyLimit: 400, pacingMode: 'pst_ist_weighted', resetWindow: 'pst', allowedPriorities: 'high_only' },
    ]);
    const service = new CommentaryService(gemmaSlowWin, ballRepo, null, {
      providers: [
        { provider: gemmaSlowWin, models: ['gemma-4-26b-a4b-it'], maxRpm: 600, timeoutMs: 1000 },
        { provider: flashCounter, models: ['gemini-3.5-flash-lite'], maxRpm: 600, timeoutMs: 1000 },
      ],
      budgetTracker: seqBudget,
      concurrency: 1,
    });
    const b1 = await ballRepo.appendBallAtomic({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 1,
      ballInOver: 1,
      legalBall: true,
      batter: 'Nikhil Sawant',
      nonStriker: 'Omkar Phadke',
      bowler: 'Sujay Shenoy',
      battingTeam: 'Mumbai Mariners',
      runsOffBat: 4,
      extrasType: null,
      extrasRuns: 0,
      totalRuns: 4,
      isWicket: false,
      wicketType: null,
      playerOut: null,
      scoreRuns: 4,
      scoreWickets: 0,
      scoreLegalBalls: 1,
      nextMatchStatus: 'live',
      nextTarget: null,
    });
    service.enqueueForBall(b1);
    await service.queue.waitForIdle(2_000);
    await service.stop();
    expect(flashCalls).toBe(0);
    expect((await ballRepo.getBallsSince('demo', 0)).balls[0]?.commentaryProvider).toBe('gemini');
    await db.close();
  });
});
