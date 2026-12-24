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
import {
  MockAiProvider,
  buildCommentaryProviderEntries,
} from '../../server/src/services/ai/provider.js';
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
  it('validates grounded commentary and rejects contradicted scores or false wickets', () => {
    const ball = makeBall();
    expect(validateCommentaryOutput('Crisp cover drive for four by Nikhil Sawant.', ball)).toBe(
      'Crisp cover drive for four by Nikhil Sawant.'
    );
    expect(validateCommentaryOutput('50/2 on the board!', ball)).toBeNull();
    expect(validateCommentaryOutput('Wicket! Clean bowled!', ball)).toBeNull();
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
      models: ['gemma-4-31b-it'],
      maxRpm: 600,
      concurrency: 1,
      timeoutMs: 80,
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

  it('prefers healthier model on repeated 503/504 and succeeds via backoff retry', async () => {
    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    let calls26b = 0;
    const provider = new MockAiProvider(async (req) => {
      if (req.model === 'gemma-4-31b-it') {
        throw new Error('504 DEADLINE_EXCEEDED');
      }
      calls26b += 1;
      if (calls26b <= 2) {
        throw new Error('503 UNAVAILABLE');
      }
      return 'Lofted straight down the ground for six!';
    });

    const service = new CommentaryService(provider, ballRepo, null, {
      models: ['gemma-4-26b-a4b-it', 'gemma-4-31b-it'],
      maxRpm: 600,
      concurrency: 1,
      timeoutMs: 1000,
      retryBackoffMs: 25,
      transientCooldownsMs: [0, 30, 60],
    });

    const addBall = (seq: number, scoreRuns: number) =>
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
        runsOffBat: 6,
        extrasType: null,
        extrasRuns: 0,
        totalRuns: 6,
        isWicket: false,
        wicketType: null,
        playerOut: null,
        scoreRuns,
        scoreWickets: 0,
        scoreLegalBalls: seq,
        nextMatchStatus: 'live',
        nextTarget: null,
      });

    const b1 = await addBall(1, 6);
    const b2 = await addBall(2, 12);
    const b3 = await addBall(3, 18);

    // b1 tries 26b (503) + 31b (504) -> fallback (both models streak=1);
    // b2 tries 26b (503, streak=2) + avoids 31b or cools 31b -> once 31b hits streak 2, b3 uses 26b and retries 26b to succeed!
    service.enqueueForBall(b1);
    await service.queue.waitForIdle(2_000);
    service.enqueueForBall(b2);
    await service.queue.waitForIdle(2_000);
    service.enqueueForBall(b3);
    await service.queue.waitForIdle(2_000);
    await service.stop();

    const res = await ballRepo.getBallsSince('demo', 0);
    // At least b2 & b3 or b3 succeeds via healthy 26b preference without deadlocked cooldowns
    expect(res.balls[2]?.commentarySource).toBe('ai');
    expect(service.queue.stats.perModelSuccess['gemma-4-26b-a4b-it']).toBeGreaterThanOrEqual(1);
    await db.close();
  });

  it('fails over immediately to Groq when Gemini returns 503/504 and degrades cleanly without GROQ_API_KEY', async () => {
    const withoutGroq = buildCommentaryProviderEntries(
      loadEnv({ AI_COMMENTARY_PROVIDER: 'gemini', GEMINI_API_KEY: 'gm_test', GROQ_API_KEY: '' })
    );
    expect(withoutGroq.map((e) => e.provider.name)).toEqual(['gemini']);

    const withGroq = buildCommentaryProviderEntries(
      loadEnv({ AI_COMMENTARY_PROVIDER: 'gemini', GEMINI_API_KEY: 'gm_test', GROQ_API_KEY: 'gsk_test' })
    );
    expect(withGroq.map((e) => e.provider.name)).toEqual(['gemini', 'groq']);

    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    const geminiMock = new MockAiProvider(async () => {
      throw new Error('503 UNAVAILABLE upstream spike');
    }, 'gemini');

    let groqCalls = 0;
    const groqMock = new MockAiProvider(async (req) => {
      groqCalls += 1;
      if (groqCalls === 1 && req.model === 'qwen/qwen3.8-27b') {
        return 'Crushed past point for four, Mariners keep the scoreboard racing!';
      }
      throw new Error('429 Groq quota reached');
    }, 'groq');

    const service = new CommentaryService(geminiMock, ballRepo, null, {
      providers: [
        { provider: geminiMock, models: ['gemma-4-26b-a4b-it'], maxRpm: 600, timeoutMs: 1000 },
        { provider: groqMock, models: ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b'], maxRpm: 600, timeoutMs: 1000 },
      ],
      concurrency: 1,
      retryBackoffMs: 20,
    });

    const addBall = (seq: number, scoreRuns: number) =>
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
        scoreRuns,
        scoreWickets: 0,
        scoreLegalBalls: seq,
        nextMatchStatus: 'live',
        nextTarget: null,
      });

    const b1 = await addBall(1, 4);
    const b2 = await addBall(2, 8);

    service.enqueueForBall(b1);
    await service.queue.waitForIdle(2_000);
    service.enqueueForBall(b2);
    await service.queue.waitForIdle(2_000);
    await service.stop();

    const { balls } = await ballRepo.getBallsSince('demo', 0);
    expect(balls[0]?.commentarySource).toBe('ai');
    expect(balls[0]?.commentaryProvider).toBe('groq');
    expect(balls[0]?.commentaryModel).toBe('qwen/qwen3.8-27b');
    expect(service.queue.stats.perProviderSuccess['groq']).toBe(1);

    // Ball 2 fails both Gemini & Groq -> falls back honestly to deterministic template
    expect(balls[1]?.commentarySource).toBe('fallback');
    expect(balls[1]?.commentaryProvider).toBe('fallback');
    expect(balls[1]?.commentaryModel).toBeNull();
    await db.close();
  });
});
