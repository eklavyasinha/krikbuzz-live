import { describe, expect, it } from 'vitest';
import {
  MAX_LEGAL_BALLS_PER_INNINGS,
  MAX_OVERS_PER_BOWLER,
  createInitialInningsState,
  generateNextDelivery,
  reconstructInningsState,
} from '../../server/src/simulator/engine.js';
import { createDbPool } from '../../server/src/db/client.js';
import { runMigrations } from '../../server/src/db/migrate.js';
import { BallRepository } from '../../server/src/repositories/ballRepo.js';
import { MatchRepository } from '../../server/src/repositories/matchRepo.js';
import { buildScoreSnapshot, type BallEvent } from '../../server/src/types/match.js';

function makeRng(seq: number[]): () => number {
  let i = 0;
  return () => {
    const val = seq[i % seq.length]!;
    i += 1;
    return val;
  };
}

describe('Cricket Simulator Engine', () => {
  it('computes overs from legal balls only and preserves over numbers across extras', () => {
    const state = createInitialInningsState('demo', 1, 1, null);
    // 0.01 = wide, 0.2 = dot, 0.5 = single, 0.9 = four ...
    const rng = makeRng([0.01, 0.2, 0.5, 0.2, 0.2, 0.2, 0.2]);

    const wide = generateNextDelivery(state, rng);
    expect(wide.legalBall).toBe(false);
    expect(wide.extrasType).toBe('wide');
    expect(wide.over).toBe(1);
    expect(wide.ballInOver).toBe(0);
    expect(wide.scoreLegalBalls).toBe(0);
    expect(wide.scoreRuns).toBe(1);

    let last = wide;
    for (let i = 0; i < 6; i++) {
      last = generateNextDelivery(state, rng);
      expect(last.legalBall).toBe(true);
      expect(last.over).toBe(1);
      expect(last.ballInOver).toBe(i + 1);
    }

    expect(last.overCompleted).toBe(true);
    expect(last.scoreLegalBalls).toBe(6);

    // Next ball starts over 2
    const over2Ball1 = generateNextDelivery(state, rng);
    expect(over2Ball1.over).toBe(2);
    expect(over2Ball1.ballInOver).toBe(1);
    expect(over2Ball1.bowler).not.toBe(wide.bowler);
  });

  it('stops innings 2 immediately when target is chased', () => {
    const state = createInitialInningsState('demo', 1, 2, 5);
    // 0.92 -> six (roll >= 0.89 && < 0.95 after scaling)
    const rng = makeRng([0.92]);
    const delivery = generateNextDelivery(state, rng);
    expect(delivery.runsOffBat).toBe(6);
    expect(delivery.scoreRuns).toBe(6);
    expect(delivery.inningsEnded).toBe(true);
    expect(delivery.matchEnded).toBe(true);
    expect(delivery.nextMatchStatus).toBe('completed');
  });

  it('reconstructs striker, non-striker, bowler overs, and score identically from persisted balls', () => {
    const state = createInitialInningsState('demo', 1, 1, null);
    const balls: BallEvent[] = [];

    for (let i = 0; i < 24; i++) {
      const d = generateNextDelivery(state);
      balls.push({
        type: 'ball',
        seq: i + 1,
        matchId: 'demo',
        cycle: d.cycle,
        innings: d.innings,
        over: d.over,
        ballInOver: d.ballInOver,
        legalBall: d.legalBall,
        batter: d.batter,
        nonStriker: d.nonStriker,
        bowler: d.bowler,
        battingTeam: d.battingTeam,
        runsOffBat: d.runsOffBat,
        extras: { type: d.extrasType, runs: d.extrasRuns },
        totalRuns: d.totalRuns,
        wicket: { isWicket: d.isWicket, type: d.wicketType, playerOut: d.playerOut },
        scoreAfter: buildScoreSnapshot(d.scoreRuns, d.scoreWickets, d.scoreLegalBalls),
        commentary: null,
        commentarySource: null,
        createdAt: new Date().toISOString(),
      });
      if (d.inningsEnded) break;
    }

    const rebuilt = reconstructInningsState('demo', 1, 1, null, balls);
    expect(rebuilt.runs).toBe(state.runs);
    expect(rebuilt.wickets).toBe(state.wickets);
    expect(rebuilt.legalBalls).toBe(state.legalBalls);
    expect(rebuilt.strikerIndex).toBe(state.strikerIndex);
    expect(rebuilt.nonStrikerIndex).toBe(state.nonStrikerIndex);
    expect(rebuilt.bowlerOvers).toEqual(state.bowlerOvers);
  });

  it('enforces max 4 overs (24 legal balls) per bowler and <= 20 overs (120 legal balls) per innings across full simulated T20 innings', () => {
    for (let run = 1; run <= 25; run++) {
      const state = createInitialInningsState('demo', run, 1, null);
      const bowlerLegalCounts = new Map<string, number>();
      let legalBalls = 0;

      while (!state.isComplete) {
        const d = generateNextDelivery(state);
        if (d.legalBall) {
          legalBalls += 1;
          bowlerLegalCounts.set(d.bowler, (bowlerLegalCounts.get(d.bowler) ?? 0) + 1);
        }
      }

      expect(legalBalls).toBeLessThanOrEqual(MAX_LEGAL_BALLS_PER_INNINGS);
      for (const [, count] of bowlerLegalCounts) {
        expect(count).toBeLessThanOrEqual(MAX_OVERS_PER_BOWLER * 6);
      }
    }
  });

  it('rejects database insertion exceeding 120 innings legal balls or 24 bowler legal balls', async () => {
    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    // Bowl 24 legal balls (4 overs) cleanly by Chirag Nadkarni across overs 1, 3, 5, 7
    let seq = 0;
    for (const over of [1, 3, 5, 7]) {
      for (let b = 1; b <= 6; b++) {
        seq += 1;
        await ballRepo.appendBallAtomic({
          matchId: 'demo',
          cycle: 1,
          innings: 1,
          over,
          ballInOver: b,
          legalBall: true,
          batter: 'Nikhil Sawant',
          nonStriker: 'Omkar Phadke',
          bowler: 'Chirag Nadkarni',
          battingTeam: 'Mumbai Mariners',
          runsOffBat: 1,
          extrasType: null,
          extrasRuns: 0,
          totalRuns: 1,
          isWicket: false,
          wicketType: null,
          playerOut: null,
          scoreRuns: seq,
          scoreWickets: 0,
          scoreLegalBalls: seq,
          nextMatchStatus: 'live',
          nextTarget: null,
        });
      }
    }

    await expect(
      ballRepo.appendBallAtomic({
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: 8,
        ballInOver: 1,
        legalBall: true,
        batter: 'Nikhil Sawant',
        nonStriker: 'Omkar Phadke',
        bowler: 'Chirag Nadkarni',
        battingTeam: 'Mumbai Mariners',
        runsOffBat: 0,
        extrasType: null,
        extrasRuns: 0,
        totalRuns: 0,
        isWicket: false,
        wicketType: null,
        playerOut: null,
        scoreRuns: seq,
        scoreWickets: 0,
        scoreLegalBalls: seq + 1,
        nextMatchStatus: 'live',
        nextTarget: null,
      })
    ).rejects.toThrow('BOWLER_OVER_LIMIT_REACHED');

    await db.close();
  });

  it('marks innings complete when 120 legal balls exist even if a legacy deploy overlap lagged scoreAfter.legalBalls', () => {
    const legacyOverlapBalls: BallEvent[] = [];
    for (let i = 1; i <= 120; i++) {
      // Simulate duplicate score_legal_balls=4 from legacy pre-guard deploy overlap so last ball says 119
      const laggedLegal = i <= 4 ? i : i - 1;
      legacyOverlapBalls.push({
        type: 'ball',
        seq: i,
        matchId: 'demo',
        cycle: 117,
        innings: 2,
        over: Math.floor((laggedLegal - 1) / 6) + 1,
        ballInOver: ((laggedLegal - 1) % 6) + 1,
        legalBall: true,
        batter: 'Zubin Mistry',
        nonStriker: 'Tanmay Iyengar',
        bowler: 'Chirag Nadkarni',
        battingTeam: 'Bengaluru Blazers',
        runsOffBat: 1,
        extras: { type: null, runs: 0 },
        totalRuns: 1,
        wicket: { isWicket: false, type: null, playerOut: null },
        scoreAfter: buildScoreSnapshot(i, 0, laggedLegal),
        commentary: null,
        commentarySource: null,
        createdAt: new Date().toISOString(),
      });
    }
    const recovered = reconstructInningsState('demo', 117, 2, 200, legacyOverlapBalls);
    expect(recovered.legalBalls).toBe(120);
    expect(recovered.isComplete).toBe(true);
  });
});
