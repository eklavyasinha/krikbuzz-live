import { describe, expect, it } from 'vitest';
import { createDbPool } from '../../server/src/db/client.js';
import { runMigrations } from '../../server/src/db/migrate.js';
import { BallRepository } from '../../server/src/repositories/ballRepo.js';
import { MatchRepository } from '../../server/src/repositories/matchRepo.js';
import {
  CommentaryService,
  buildFallbackCommentary,
  validateCommentaryOutput,
} from '../../server/src/services/ai/commentary.js';
import { MockAiProvider } from '../../server/src/services/ai/provider.js';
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
});
