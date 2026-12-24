import { reconstructInningsState } from '../simulator/engine.js';
import {
  buildScoreSnapshot,
  computeRunRate,
  formatOvers,
  type BallEvent,
  type MatchSummary,
} from '../types/match.js';

export interface BatterStats {
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  batter: string;
  runs: number;
  overs: string;
  bowler: string;
  wicketType: string | null;
}

export interface OverTotal {
  over: number;
  runs: number;
  wickets: number;
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  score: MatchSummary['score'];
  extras: {
    total: number;
    wides: number;
    noBalls: number;
  };
  batters: BatterStats[];
  bowlers: BowlerStats[];
  fallOfWickets: FallOfWicket[];
  overTotals: OverTotal[];
  fours: number;
  sixes: number;
}

export interface MatchScorecardFacts {
  matchId: string;
  title: string;
  status: MatchSummary['status'];
  cycle: number;
  currentInnings: 1 | 2;
  target: number | null;
  requiredRuns: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  currentScore: MatchSummary['score'];
  currentBatters: [string, string] | null;
  currentBowler: string | null;
  recentBalls: BallEvent[];
  innings: InningsScorecard[];
}

function buildInningsScorecard(
  inningsNum: 1 | 2,
  balls: BallEvent[],
  teams: MatchSummary['teams']
): InningsScorecard | null {
  if (balls.length === 0) return null;

  const first = balls[0]!;
  const battingTeam = first.battingTeam;
  const bowlingTeam =
    teams.find((t) => t.name !== battingTeam)?.name ?? 'Opposition';

  const batterMap = new Map<string, BatterStats>();
  const batterOrder: string[] = [];
  const ensureBatter = (name: string): BatterStats => {
    let b = batterMap.get(name);
    if (!b) {
      b = {
        name,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: null,
      };
      batterMap.set(name, b);
      batterOrder.push(name);
    }
    return b;
  };

  const bowlerMap = new Map<string, BowlerStats>();
  const bowlerOrder: string[] = [];
  const ensureBowler = (name: string): BowlerStats => {
    let bw = bowlerMap.get(name);
    if (!bw) {
      bw = {
        name,
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: 0,
      };
      bowlerMap.set(name, bw);
      bowlerOrder.push(name);
    }
    return bw;
  };

  const overMap = new Map<number, OverTotal>();
  const fallOfWickets: FallOfWicket[] = [];
  let wides = 0;
  let noBalls = 0;
  let fours = 0;
  let sixes = 0;

  for (const ball of balls) {
    const striker = ensureBatter(ball.batter);
    ensureBatter(ball.nonStriker);
    const bowler = ensureBowler(ball.bowler);

    if (ball.extras.type !== 'wide') {
      striker.ballsFaced += 1;
    }
    striker.runs += ball.runsOffBat;
    if (ball.runsOffBat === 4) {
      striker.fours += 1;
      fours += 1;
    } else if (ball.runsOffBat === 6) {
      striker.sixes += 1;
      sixes += 1;
    }

    if (ball.extras.type === 'wide') {
      wides += ball.extras.runs;
      bowler.wides += 1;
    } else if (ball.extras.type === 'no_ball') {
      noBalls += ball.extras.runs;
      bowler.noBalls += 1;
    }

    if (ball.legalBall) {
      bowler.legalBalls += 1;
    }
    bowler.runsConceded += ball.totalRuns;

    if (ball.wicket.isWicket) {
      const outName = ball.wicket.playerOut ?? ball.batter;
      const outBatter = ensureBatter(outName);
      outBatter.isOut = true;
      outBatter.dismissal = `${ball.wicket.type ?? 'out'} b ${ball.bowler}`;
      if (ball.wicket.type !== 'run_out') {
        bowler.wickets += 1;
      }
      fallOfWickets.push({
        wicketNumber: ball.scoreAfter.wickets,
        batter: outName,
        runs: ball.scoreAfter.runs,
        overs: ball.scoreAfter.overs,
        bowler: ball.bowler,
        wicketType: ball.wicket.type,
      });
    }

    const ov = overMap.get(ball.over) ?? { over: ball.over, runs: 0, wickets: 0 };
    ov.runs += ball.totalRuns;
    if (ball.wicket.isWicket) ov.wickets += 1;
    overMap.set(ball.over, ov);
  }

  const batters = batterOrder.map((name) => {
    const b = batterMap.get(name)!;
    return {
      ...b,
      strikeRate: b.ballsFaced > 0 ? Number(((b.runs * 100) / b.ballsFaced).toFixed(2)) : 0,
    };
  });

  const bowlers = bowlerOrder.map((name) => {
    const bw = bowlerMap.get(name)!;
    return {
      ...bw,
      overs: formatOvers(bw.legalBalls),
      economy: computeRunRate(bw.runsConceded, bw.legalBalls),
    };
  });

  const last = balls[balls.length - 1]!;
  const overTotals = Array.from(overMap.values()).sort((a, b) => a.over - b.over);

  return {
    innings: inningsNum,
    battingTeam,
    bowlingTeam,
    score: buildScoreSnapshot(
      last.scoreAfter.runs,
      last.scoreAfter.wickets,
      last.scoreAfter.legalBalls
    ),
    extras: {
      total: wides + noBalls,
      wides,
      noBalls,
    },
    batters,
    bowlers,
    fallOfWickets,
    overTotals,
    fours,
    sixes,
  };
}

export function computeMatchScorecardFacts(
  match: MatchSummary,
  cycleBalls: BallEvent[]
): MatchScorecardFacts {
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

  const innings: InningsScorecard[] = [];
  const card1 = buildInningsScorecard(1, inn1Balls, match.teams);
  if (card1) innings.push(card1);
  const card2 = buildInningsScorecard(2, inn2Balls, match.teams);
  if (card2) innings.push(card2);

  const activeBalls = match.currentInnings === 2 ? inn2Balls : inn1Balls;
  let currentBatters: [string, string] | null = null;
  let currentBowler: string | null = null;

  if (activeBalls.length > 0 && match.status === 'live') {
    const postState = reconstructInningsState(
      match.id,
      match.cycle,
      match.currentInnings,
      match.target,
      activeBalls
    );
    if (!postState.isComplete) {
      currentBatters = [
        postState.battingSquad.players[postState.strikerIndex]!.name,
        postState.battingSquad.players[postState.nonStrikerIndex]!.name,
      ];
      currentBowler = postState.currentBowler;
    }
  }

  let requiredRuns: number | null = null;
  let ballsRemaining: number | null = null;
  let requiredRunRate: number | null = null;

  if (match.target !== null) {
    if (match.currentInnings === 2) {
      requiredRuns = Math.max(0, match.target - match.score.runs);
      ballsRemaining = Math.max(0, 120 - match.score.legalBalls);
      if (requiredRuns > 0 && ballsRemaining > 0) {
        requiredRunRate = Number(((requiredRuns * 6) / ballsRemaining).toFixed(2));
      } else if (requiredRuns === 0) {
        requiredRunRate = 0;
      }
    } else if (match.status === 'innings_break') {
      requiredRuns = match.target;
      ballsRemaining = 120;
      requiredRunRate = Number(((match.target * 6) / 120).toFixed(2));
    }
  }

  return {
    matchId: match.id,
    title: match.title,
    status: match.status,
    cycle: match.cycle,
    currentInnings: match.currentInnings,
    target: match.target,
    requiredRuns,
    ballsRemaining,
    requiredRunRate,
    currentScore: match.score,
    currentBatters,
    currentBowler,
    recentBalls: cycleBalls.slice(-18),
    innings,
  };
}
