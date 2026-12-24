import {
  DEMO_MATCH_ID,
  DEMO_TEAM_A,
  DEMO_TEAM_B,
  type FictionalSquad,
} from './teams.js';
import type { BallEvent, ExtrasType, MatchStatus } from '../types/match.js';

export const MAX_OVERS_PER_INNINGS = 20;
export const MAX_LEGAL_BALLS_PER_INNINGS = MAX_OVERS_PER_INNINGS * 6;
export const MAX_WICKETS = 10;
export const MAX_OVERS_PER_BOWLER = 4;

export interface InningsState {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  target: number | null;
  battingSquad: FictionalSquad;
  bowlingSquad: FictionalSquad;
  runs: number;
  wickets: number;
  legalBalls: number;
  strikerIndex: number;
  nonStrikerIndex: number;
  nextBatterIndex: number;
  currentBowler: string;
  lastBowler: string | null;
  bowlerOvers: Record<string, number>;
  isComplete: boolean;
}

export interface GeneratedDelivery {
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  legalBall: boolean;
  batter: string;
  nonStriker: string;
  bowler: string;
  battingTeam: string;
  runsOffBat: number;
  extrasType: ExtrasType;
  extrasRuns: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  playerOut: string | null;
  scoreRuns: number;
  scoreWickets: number;
  scoreLegalBalls: number;
  nextMatchStatus: MatchStatus;
  nextTarget: number | null;
  inningsEnded: boolean;
  matchEnded: boolean;
  overCompleted: boolean;
}

export function getSquadsForInnings(
  cycle: number,
  innings: 1 | 2
): { battingSquad: FictionalSquad; bowlingSquad: FictionalSquad } {
  const teamABatsFirst = cycle % 2 === 1;
  const firstBats = teamABatsFirst ? DEMO_TEAM_A : DEMO_TEAM_B;
  const secondBats = teamABatsFirst ? DEMO_TEAM_B : DEMO_TEAM_A;
  return innings === 1
    ? { battingSquad: firstBats, bowlingSquad: secondBats }
    : { battingSquad: secondBats, bowlingSquad: firstBats };
}

export function selectNextBowler(
  bowlingSquad: FictionalSquad,
  bowlerOvers: Record<string, number>,
  lastBowler: string | null,
  rng: () => number
): string {
  const bowlers = bowlingSquad.players.filter((p) => p.canBowl).map((p) => p.name);
  const candidates = bowlers.filter(
    (name) => name !== lastBowler && (bowlerOvers[name] ?? 0) < MAX_OVERS_PER_BOWLER
  );

  if (candidates.length > 0) {
    return candidates[Math.floor(rng() * candidates.length)]!;
  }

  // Fallback if quota conflicts late in an innings: relax 4-over cap before repeating bowler
  const nonConsecutive = bowlers.filter((name) => name !== lastBowler);
  if (nonConsecutive.length > 0) {
    return nonConsecutive[Math.floor(rng() * nonConsecutive.length)]!;
  }

  return bowlers[0]!;
}

export function createInitialInningsState(
  matchId: string,
  cycle: number,
  innings: 1 | 2,
  target: number | null
): InningsState {
  const { battingSquad, bowlingSquad } = getSquadsForInnings(cycle, innings);
  const bowlers = bowlingSquad.players.filter((p) => p.canBowl);
  return {
    matchId,
    cycle,
    innings,
    target,
    battingSquad,
    bowlingSquad,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
    currentBowler: bowlers[0]!.name,
    lastBowler: null,
    bowlerOvers: {},
    isComplete: false,
  };
}

export function reconstructInningsState(
  matchId: string,
  cycle: number,
  innings: 1 | 2,
  target: number | null,
  balls: BallEvent[],
  rng: () => number = Math.random
): InningsState {
  const state = createInitialInningsState(matchId, cycle, innings, target);
  if (balls.length === 0) {
    return state;
  }

  for (const ball of balls) {
    state.currentBowler = ball.bowler;
    state.runs = ball.scoreAfter.runs;
    state.wickets = ball.scoreAfter.wickets;
    state.legalBalls = ball.scoreAfter.legalBalls;

    const batterIdx = state.battingSquad.players.findIndex((p) => p.name === ball.batter);
    const nonStrikerIdx = state.battingSquad.players.findIndex((p) => p.name === ball.nonStriker);
    if (batterIdx >= 0) state.strikerIndex = batterIdx;
    if (nonStrikerIdx >= 0) state.nonStrikerIndex = nonStrikerIdx;
    state.nextBatterIndex = Math.max(
      state.nextBatterIndex,
      Math.max(state.strikerIndex, state.nonStrikerIndex) + 1
    );

    if (ball.wicket.isWicket && state.wickets < MAX_WICKETS && state.nextBatterIndex < 11) {
      state.strikerIndex = state.nextBatterIndex;
      state.nextBatterIndex += 1;
    }

    if (ball.runsOffBat % 2 === 1) {
      const tmp = state.strikerIndex;
      state.strikerIndex = state.nonStrikerIndex;
      state.nonStrikerIndex = tmp;
    }

    if (ball.legalBall && state.legalBalls > 0 && state.legalBalls % 6 === 0) {
      state.bowlerOvers[state.currentBowler] =
        (state.bowlerOvers[state.currentBowler] ?? 0) + 1;
      const tmp = state.strikerIndex;
      state.strikerIndex = state.nonStrikerIndex;
      state.nonStrikerIndex = tmp;
      state.lastBowler = state.currentBowler;
      state.currentBowler = selectNextBowler(
        state.bowlingSquad,
        state.bowlerOvers,
        state.lastBowler,
        rng
      );
    }
  }

  state.isComplete = checkInningsEnded(
    state.innings,
    state.runs,
    state.wickets,
    state.legalBalls,
    state.target
  );
  return state;
}

export function checkInningsEnded(
  innings: 1 | 2,
  runs: number,
  wickets: number,
  legalBalls: number,
  target: number | null
): boolean {
  if (wickets >= MAX_WICKETS || legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS) {
    return true;
  }
  if (innings === 2 && target !== null && runs >= target) {
    return true;
  }
  return false;
}

interface RawOutcome {
  legalBall: boolean;
  runsOffBat: number;
  extrasType: ExtrasType;
  extrasRuns: number;
  isWicket: boolean;
  wicketType: string | null;
}

function sampleWicketType(rng: () => number): string {
  const r = rng();
  if (r < 0.55) return 'caught';
  if (r < 0.77) return 'bowled';
  if (r < 0.9) return 'lbw';
  return 'run_out';
}

export function sampleDeliveryOutcome(rng: () => number = Math.random): RawOutcome {
  const roll = rng();

  // Extras (~4.5%): wide 3.0%, no_ball 1.5%
  if (roll < 0.03) {
    return {
      legalBall: false,
      runsOffBat: 0,
      extrasType: 'wide',
      extrasRuns: 1,
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.045) {
    return {
      legalBall: false,
      runsOffBat: 0,
      extrasType: 'no_ball',
      extrasRuns: 1,
      isWicket: false,
      wicketType: null,
    };
  }

  // Legal balls (~95.5% scaled over 0.045..1.0)
  const r = (roll - 0.045) / 0.955;
  if (r < 0.33) {
    return { legalBall: true, runsOffBat: 0, extrasType: null, extrasRuns: 0, isWicket: false, wicketType: null };
  }
  if (r < 0.67) {
    return { legalBall: true, runsOffBat: 1, extrasType: null, extrasRuns: 0, isWicket: false, wicketType: null };
  }
  if (r < 0.75) {
    return { legalBall: true, runsOffBat: 2, extrasType: null, extrasRuns: 0, isWicket: false, wicketType: null };
  }
  if (r < 0.76) {
    return { legalBall: true, runsOffBat: 3, extrasType: null, extrasRuns: 0, isWicket: false, wicketType: null };
  }
  if (r < 0.89) {
    return { legalBall: true, runsOffBat: 4, extrasType: null, extrasRuns: 0, isWicket: false, wicketType: null };
  }
  if (r < 0.95) {
    return { legalBall: true, runsOffBat: 6, extrasType: null, extrasRuns: 0, isWicket: false, wicketType: null };
  }

  return {
    legalBall: true,
    runsOffBat: 0,
    extrasType: null,
    extrasRuns: 0,
    isWicket: true,
    wicketType: sampleWicketType(rng),
  };
}

export function generateNextDelivery(
  state: InningsState,
  rng: () => number = Math.random
): GeneratedDelivery {
  if (state.isComplete) {
    throw new Error('Cannot generate delivery for completed innings');
  }

  const striker = state.battingSquad.players[state.strikerIndex]!.name;
  const nonStriker = state.battingSquad.players[state.nonStrikerIndex]!.name;
  const bowler = state.currentBowler;

  const over = Math.floor(state.legalBalls / 6) + 1;
  const outcome = sampleDeliveryOutcome(rng);
  const totalRuns = outcome.runsOffBat + outcome.extrasRuns;

  const nextLegalBalls = outcome.legalBall ? state.legalBalls + 1 : state.legalBalls;
  const ballInOver = nextLegalBalls % 6 === 0 && nextLegalBalls > 0 && Math.floor(nextLegalBalls / 6) === over
    ? 6
    : nextLegalBalls % 6;

  const nextRuns = state.runs + totalRuns;
  const nextWickets = outcome.isWicket ? state.wickets + 1 : state.wickets;

  state.runs = nextRuns;
  state.wickets = nextWickets;
  state.legalBalls = nextLegalBalls;

  const playerOut = outcome.isWicket ? striker : null;
  if (outcome.isWicket && nextWickets < MAX_WICKETS && state.nextBatterIndex < 11) {
    state.strikerIndex = state.nextBatterIndex;
    state.nextBatterIndex += 1;
  }

  if (outcome.runsOffBat % 2 === 1) {
    const tmp = state.strikerIndex;
    state.strikerIndex = state.nonStrikerIndex;
    state.nonStrikerIndex = tmp;
  }

  const overCompleted = outcome.legalBall && nextLegalBalls > 0 && nextLegalBalls % 6 === 0;
  const inningsEnded = checkInningsEnded(
    state.innings,
    nextRuns,
    nextWickets,
    nextLegalBalls,
    state.target
  );
  state.isComplete = inningsEnded;

  if (overCompleted && !inningsEnded) {
    state.bowlerOvers[bowler] = (state.bowlerOvers[bowler] ?? 0) + 1;
    const tmp = state.strikerIndex;
    state.strikerIndex = state.nonStrikerIndex;
    state.nonStrikerIndex = tmp;
    state.lastBowler = bowler;
    state.currentBowler = selectNextBowler(
      state.bowlingSquad,
      state.bowlerOvers,
      state.lastBowler,
      rng
    );
  }

  let nextMatchStatus: MatchStatus = 'live';
  let nextTarget = state.target;
  let matchEnded = false;

  if (inningsEnded) {
    if (state.innings === 1) {
      nextMatchStatus = 'innings_break';
      nextTarget = nextRuns + 1;
    } else {
      nextMatchStatus = 'completed';
      matchEnded = true;
    }
  }

  return {
    cycle: state.cycle,
    innings: state.innings,
    over,
    ballInOver,
    legalBall: outcome.legalBall,
    batter: striker,
    nonStriker,
    bowler,
    battingTeam: state.battingSquad.name,
    runsOffBat: outcome.runsOffBat,
    extrasType: outcome.extrasType,
    extrasRuns: outcome.extrasRuns,
    totalRuns,
    isWicket: outcome.isWicket,
    wicketType: outcome.wicketType,
    playerOut,
    scoreRuns: nextRuns,
    scoreWickets: nextWickets,
    scoreLegalBalls: nextLegalBalls,
    nextMatchStatus,
    nextTarget,
    inningsEnded,
    matchEnded,
    overCompleted,
  };
}

export function getDemoMatchId(): string {
  return DEMO_MATCH_ID;
}
