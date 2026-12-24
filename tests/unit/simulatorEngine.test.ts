import { describe, expect, it } from 'vitest';
import {
  createInitialInningsState,
  generateNextDelivery,
  reconstructInningsState,
} from '../../server/src/simulator/engine.js';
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
});
