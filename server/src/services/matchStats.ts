import {
  createInitialInningsState,
  getSquadsForInnings,
  reconstructInningsState,
} from '../simulator/engine.js';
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

export interface PartnershipSummary {
  runs: number;
  balls: number;
}

export interface LastWicketSummary {
  batter: string;
  runs: number;
  ballsFaced: number;
  dismissal: string;
  teamScore: string;
}

export interface WinProbabilityEstimate {
  teamA: number;
  teamB: number;
  teamAName: string;
  teamBName: string;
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
  currentPartnership: PartnershipSummary | null;
  lastWicket: LastWicketSummary | null;
  winProbability: WinProbabilityEstimate;
  recentBalls: BallEvent[];
  innings: InningsScorecard[];
}

export function formatDismissalText(
  ball: BallEvent,
  bowlingSquadPlayers: string[]
): string {
  const wicketType = ball.wicket.type ?? 'out';
  if (wicketType === 'run_out') return 'run out';
  if (wicketType === 'caught') {
    if (bowlingSquadPlayers.length > 0) {
      const idx = (ball.seq * 7 + ball.over * 3 + ball.ballInOver) % bowlingSquadPlayers.length;
      const fielder = bowlingSquadPlayers[idx]!;
      if (fielder === ball.bowler) {
        return `c & b ${ball.bowler}`;
      }
      return `c ${fielder} b ${ball.bowler}`;
    }
    return `caught b ${ball.bowler}`;
  }
  return `${wicketType} b ${ball.bowler}`;
}

export function buildInningsScorecard(
  inningsNum: 1 | 2,
  balls: BallEvent[],
  teams: MatchSummary['teams']
): InningsScorecard | null {
  if (balls.length === 0) return null;

  const first = balls[0]!;
  const battingTeam = first.battingTeam;
  const bowlingTeam =
    teams.find((t) => t.name !== battingTeam)?.name ?? 'Opposition';
  const bowlingSquadNames = getSquadsForInnings(first.cycle, inningsNum).bowlingSquad.players.map(
    (p) => p.name
  );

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
      outBatter.dismissal = formatDismissalText(ball, bowlingSquadNames);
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

export function computeWinProbability(
  match: MatchSummary,
  card1: InningsScorecard | null,
  card2: InningsScorecard | null
): WinProbabilityEstimate {
  const teamAName = match.teams[0].name;
  const teamBName = match.teams[1].name;
  const inn1BattingTeam = card1?.battingTeam ?? teamAName;
  const inn2BattingTeam =
    card2?.battingTeam ?? (inn1BattingTeam === teamAName ? teamBName : teamAName);

  const assignFromBatting = (
    battingTeamName: string,
    battingWinPct: number
  ): WinProbabilityEstimate => {
    const clamped = Math.max(0, Math.min(100, Math.round(battingWinPct)));
    const teamA = battingTeamName === teamAName ? clamped : 100 - clamped;
    return {
      teamA,
      teamB: 100 - teamA,
      teamAName,
      teamBName,
    };
  };

  if (match.status === 'completed' && match.target !== null) {
    if (match.score.runs >= match.target) {
      return assignFromBatting(inn2BattingTeam, 100);
    }
    if (match.score.runs === match.target - 1) {
      return { teamA: 50, teamB: 50, teamAName, teamBName };
    }
    return assignFromBatting(inn1BattingTeam, 100);
  }

  // Innings 1 (or innings break): project final total against T20 par (165 runs / 8.25 RPO)
  // calibrating wicket health against expected wickets lost at the current stage of the innings.
  if (match.currentInnings === 1 || match.target === null) {
    const legalBalls = match.score.legalBalls;
    const wicketsInHand = Math.max(0, 10 - match.score.wickets);
    const inningsEnded = match.status === 'innings_break' || wicketsInHand === 0 || legalBalls >= 120;
    const remainingOvers = inningsEnded ? 0 : Math.max(0, (120 - legalBalls) / 6);
    const sampleWeight = 0.15 + 0.45 * (legalBalls / 120);
    const blendedRpo =
      legalBalls > 0
        ? match.score.runRate * sampleWeight + 8.35 * (1 - sampleWeight)
        : 8.35;
    const expectedWicketsInHand = 10 - 6.0 * (legalBalls / 120);
    const resourceRatio = wicketsInHand / Math.max(1, expectedWicketsInHand);
    const survivalExponent = wicketsInHand < expectedWicketsInHand ? 0.85 : 0.45;
    const wicketFactor =
      wicketsInHand === 0
        ? 0
        : Math.max(0.25, Math.min(1.06, Math.pow(resourceRatio, survivalExponent)));
    const projectedTotal =
      legalBalls === 0
        ? 165
        : match.score.runs + remainingOvers * blendedRpo * wicketFactor;
    const z = (projectedTotal - 165) / 22;
    const rawPct = 100 / (1 + Math.exp(-z));
    return assignFromBatting(inn1BattingTeam, Math.max(4, Math.min(96, rawPct)));
  }

  // Innings 2 chase: evaluate remaining runs vs T20 resource-adjusted run expectation + rate momentum
  const runsNeeded = Math.max(0, match.target - match.score.runs);
  if (runsNeeded === 0) {
    return assignFromBatting(inn2BattingTeam, 100);
  }

  const ballsLeft = Math.max(0, 120 - match.score.legalBalls);
  const wicketsInHand = Math.max(0, 10 - match.score.wickets);
  if (ballsLeft === 0 || wicketsInHand === 0) {
    return runsNeeded === 1
      ? { teamA: 50, teamB: 50, teamAName, teamBName }
      : assignFromBatting(inn2BattingTeam, 0);
  }

  const rrr = (runsNeeded * 6) / ballsLeft;
  const bayesianCrr = ((match.score.runs + 16.5) * 6) / (match.score.legalBalls + 12);
  const expectedRemRuns =
    165 * Math.pow(ballsLeft / 120, 0.78) * Math.pow(wicketsInHand / 10, 0.42);
  const marginRuns = expectedRemRuns - runsNeeded;
  const spreadScale = Math.max(10, 26 * Math.sqrt(ballsLeft / 120));
  const z = marginRuns / spreadScale + (bayesianCrr - rrr) * 0.08;
  const rawChasePct = 100 / (1 + Math.exp(-z));
  return assignFromBatting(inn2BattingTeam, Math.max(4, Math.min(96, rawChasePct)));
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
  const activeCard = match.currentInnings === 2 ? card2 : card1;
  let currentBatters: [string, string] | null = null;
  let currentBowler: string | null = null;

  if (match.status === 'live') {
    if (activeBalls.length === 0) {
      const preState = createInitialInningsState(
        match.id,
        match.cycle,
        match.currentInnings,
        match.target
      );
      currentBatters = [
        preState.battingSquad.players[preState.strikerIndex]!.name,
        preState.battingSquad.players[preState.nonStrikerIndex]!.name,
      ];
      currentBowler = preState.currentBowler;
    } else {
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
      } else {
        currentBowler = activeBalls[activeBalls.length - 1]!.bowler;
      }
    }
  } else if (activeBalls.length > 0) {
    currentBowler = activeBalls[activeBalls.length - 1]!.bowler;
  }

  let currentPartnership: PartnershipSummary | null = null;
  if (activeBalls.length > 0 && match.status === 'live') {
    let lastWicketIdx = -1;
    for (let i = activeBalls.length - 1; i >= 0; i--) {
      if (activeBalls[i]!.wicket.isWicket) {
        lastWicketIdx = i;
        break;
      }
    }
    const standBalls = activeBalls.slice(lastWicketIdx + 1);
    let runs = 0;
    let legalCount = 0;
    for (const b of standBalls) {
      runs += b.totalRuns;
      if (b.legalBall) legalCount += 1;
    }
    currentPartnership = { runs, balls: legalCount };
  }

  let lastWicket: LastWicketSummary | null = null;
  if (activeCard && activeCard.fallOfWickets.length > 0) {
    const fow = activeCard.fallOfWickets[activeCard.fallOfWickets.length - 1]!;
    const outBatter = activeCard.batters.find((b) => b.name === fow.batter);
    const wicketLabel = fow.wicketType ? fow.wicketType.replace('_', ' ') : 'out';
    lastWicket = {
      batter: fow.batter,
      runs: outBatter?.runs ?? 0,
      ballsFaced: outBatter?.ballsFaced ?? 0,
      dismissal:
        outBatter?.dismissal ??
        `${wicketLabel} b ${fow.bowler}`,
      teamScore: `${fow.runs}/${fow.wicketNumber} (${fow.overs})`,
    };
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

  const winProbability = computeWinProbability(match, card1, card2);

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
    currentPartnership,
    lastWicket,
    winProbability,
    recentBalls: cycleBalls.slice(-18),
    innings,
  };
}
