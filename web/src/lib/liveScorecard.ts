import type {
  BallEvent,
  BatterStats,
  BowlerStats,
  InningsScorecard,
  MatchScorecardFacts,
  MatchStatus,
  MatchSummary,
} from './types';

interface SquadPlayer {
  name: string;
  canBowl: boolean;
}

const SQUAD_MAR: { name: string; players: SquadPlayer[] } = {
  name: 'Mumbai Mariners',
  players: [
    { name: 'Nikhil Sawant', canBowl: false },
    { name: 'Omkar Phadke', canBowl: false },
    { name: 'Tejas Bapat', canBowl: false },
    { name: 'Devansh Kulkarni', canBowl: false },
    { name: 'Kunal Dandekar', canBowl: true },
    { name: 'Samarth Gadgil', canBowl: true },
    { name: 'Pranav Patwardhan', canBowl: true },
    { name: 'Pritam Naik', canBowl: true },
    { name: 'Ritesh Bhosale', canBowl: true },
    { name: 'Chirag Nadkarni', canBowl: true },
    { name: 'Varun Gokhale', canBowl: true },
  ],
};

const SQUAD_BLZ: { name: string; players: SquadPlayer[] } = {
  name: 'Bengaluru Blazers',
  players: [
    { name: 'Zubin Mistry', canBowl: false },
    { name: 'Tanmay Iyengar', canBowl: false },
    { name: 'Hriday Subramanian', canBowl: false },
    { name: 'Prashant Prabhu', canBowl: false },
    { name: 'Faizan Merchant', canBowl: true },
    { name: 'Sahil Chatterjee', canBowl: true },
    { name: 'Nitin Murthy', canBowl: true },
    { name: 'Sujay Shenoy', canBowl: true },
    { name: 'Raghav Krishnan', canBowl: true },
    { name: 'Tushar Kamath', canBowl: true },
    { name: 'Harish Gowda', canBowl: true },
  ],
};

function getSquadsForInnings(cycle: number, innings: 1 | 2) {
  const teamABatsFirst = cycle % 2 === 1;
  const firstBats = teamABatsFirst ? SQUAD_MAR : SQUAD_BLZ;
  const secondBats = teamABatsFirst ? SQUAD_BLZ : SQUAD_MAR;
  return innings === 1
    ? { battingSquad: firstBats, bowlingSquad: secondBats }
    : { battingSquad: secondBats, bowlingSquad: firstBats };
}

function getSquadByTeamName(teamName: string): SquadPlayer[] {
  if (teamName === SQUAD_MAR.name) return SQUAD_MAR.players;
  if (teamName === SQUAD_BLZ.name) return SQUAD_BLZ.players;
  return [];
}

function formatClientDismissal(ball: BallEvent, bowlingTeamName: string): string {
  const wicketType = ball.wicket.type ?? 'out';
  if (wicketType === 'run_out') return 'run out';
  if (wicketType === 'caught') {
    const bowlingSquadPlayers = getSquadByTeamName(bowlingTeamName).map((p) => p.name);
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

function formatOvers(legalBalls: number): string {
  const overs = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${overs}.${rem}`;
}

function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls === 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function computeClientWinProbability(
  match: MatchSummary,
  card1: InningsScorecard | null,
  card2: InningsScorecard | null
): NonNullable<MatchScorecardFacts['winProbability']> {
  const teamAName = match.teams[0].name;
  const teamBName = match.teams[1].name;
  const inn1BattingTeam = card1?.battingTeam ?? getSquadsForInnings(match.cycle, 1).battingSquad.name;
  const inn2BattingTeam =
    card2?.battingTeam ?? (inn1BattingTeam === teamAName ? teamBName : teamAName);

  const assignFromBatting = (
    battingTeamName: string,
    battingWinPct: number
  ): NonNullable<MatchScorecardFacts['winProbability']> => {
    const clamped = Math.max(0, Math.min(100, Math.round(battingWinPct)));
    const teamA = battingTeamName === teamAName ? clamped : 100 - clamped;
    return { teamA, teamB: 100 - teamA, teamAName, teamBName };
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
      legalBalls === 0 ? 165 : match.score.runs + remainingOvers * blendedRpo * wicketFactor;
    const z = (projectedTotal - 165) / 22;
    const rawPct = 100 / (1 + Math.exp(-z));
    return assignFromBatting(inn1BattingTeam, Math.max(4, Math.min(96, rawPct)));
  }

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

export function deriveMatchAfterBall(prevMatch: MatchSummary, ball: BallEvent): MatchSummary {
  const isNewCycle = prevMatch.cycle !== ball.cycle;
  const currentTarget = isNewCycle ? null : prevMatch.target;
  const inningsEnded =
    ball.scoreAfter.wickets >= 10 ||
    ball.scoreAfter.legalBalls >= 120 ||
    (ball.innings === 2 && currentTarget !== null && ball.scoreAfter.runs >= currentTarget);

  let status: MatchStatus = 'live';
  let target = currentTarget;
  if (inningsEnded) {
    if (ball.innings === 1) {
      status = 'innings_break';
      target = ball.scoreAfter.runs + 1;
    } else {
      status = 'completed';
    }
  }

  return {
    ...prevMatch,
    status,
    cycle: ball.cycle,
    currentInnings: ball.innings,
    score: ball.scoreAfter,
    target,
    lastSeq: Math.max(prevMatch.lastSeq, ball.seq),
    updatedAt: ball.createdAt,
  };
}

function cloneInningsCard(card: InningsScorecard): InningsScorecard {
  return {
    ...card,
    score: { ...card.score },
    extras: { ...card.extras },
    batters: card.batters.map((b) => ({ ...b })),
    bowlers: card.bowlers.map((bw) => ({ ...bw })),
    fallOfWickets: card.fallOfWickets.map((f) => ({ ...f })),
    overTotals: card.overTotals.map((o) => ({ ...o })),
  };
}

export function applyBallToScorecard(
  prevScorecard: MatchScorecardFacts | null,
  ball: BallEvent,
  nextMatch: MatchSummary
): MatchScorecardFacts {
  const isNewCycle = !prevScorecard || prevScorecard.cycle !== ball.cycle;
  const baseInnings: InningsScorecard[] = isNewCycle
    ? []
    : prevScorecard.innings.map(cloneInningsCard);

  let cardIdx = baseInnings.findIndex((i) => i.innings === ball.innings);
  const switchedInnings = !isNewCycle && prevScorecard.currentInnings !== ball.innings;

  if (cardIdx < 0) {
    const bowlingTeam =
      nextMatch.teams.find((t) => t.name !== ball.battingTeam)?.name ?? 'Opposition';
    baseInnings.push({
      innings: ball.innings,
      battingTeam: ball.battingTeam,
      bowlingTeam,
      score: { ...ball.scoreAfter },
      extras: { total: 0, wides: 0, noBalls: 0 },
      batters: [],
      bowlers: [],
      fallOfWickets: [],
      overTotals: [],
      fours: 0,
      sixes: 0,
    });
    cardIdx = baseInnings.length - 1;
  }

  const card = baseInnings[cardIdx]!;
  const hadPriorBalls = card.batters.length > 0 || card.bowlers.length > 0;

  const ensureBatter = (name: string): BatterStats => {
    let b = card.batters.find((x) => x.name === name);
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
      card.batters.push(b);
    }
    return b;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let bw = card.bowlers.find((x) => x.name === name);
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
      card.bowlers.push(bw);
    }
    return bw;
  };

  const striker = ensureBatter(ball.batter);
  ensureBatter(ball.nonStriker);
  const bowler = ensureBowler(ball.bowler);

  if (ball.extras.type !== 'wide') {
    striker.ballsFaced += 1;
  }
  striker.runs += ball.runsOffBat;
  if (ball.runsOffBat === 4) {
    striker.fours += 1;
    card.fours += 1;
  } else if (ball.runsOffBat === 6) {
    striker.sixes += 1;
    card.sixes += 1;
  }
  striker.strikeRate =
    striker.ballsFaced > 0 ? Number(((striker.runs * 100) / striker.ballsFaced).toFixed(2)) : 0;

  if (ball.extras.type === 'wide') {
    card.extras.wides += ball.extras.runs;
    card.extras.total += ball.extras.runs;
    bowler.wides += 1;
  } else if (ball.extras.type === 'no_ball') {
    card.extras.noBalls += ball.extras.runs;
    card.extras.total += ball.extras.runs;
    bowler.noBalls += 1;
  }

  if (ball.legalBall) {
    bowler.legalBalls += 1;
  }
  bowler.runsConceded += ball.totalRuns;
  bowler.overs = formatOvers(bowler.legalBalls);
  bowler.economy = computeRunRate(bowler.runsConceded, bowler.legalBalls);

  if (ball.wicket.isWicket) {
    const outName = ball.wicket.playerOut ?? ball.batter;
    const outBatter = ensureBatter(outName);
    outBatter.isOut = true;
    outBatter.dismissal = formatClientDismissal(ball, card.bowlingTeam);
    if (ball.wicket.type !== 'run_out') {
      bowler.wickets += 1;
    }
    card.fallOfWickets.push({
      wicketNumber: ball.scoreAfter.wickets,
      batter: outName,
      runs: ball.scoreAfter.runs,
      overs: ball.scoreAfter.overs,
      bowler: ball.bowler,
      wicketType: ball.wicket.type,
    });
  }

  let ov = card.overTotals.find((o) => o.over === ball.over);
  if (!ov) {
    ov = { over: ball.over, runs: 0, wickets: 0 };
    card.overTotals.push(ov);
    card.overTotals.sort((a, b) => a.over - b.over);
  }
  ov.runs += ball.totalRuns;
  if (ball.wicket.isWicket) {
    ov.wickets += 1;
  }

  card.score = { ...ball.scoreAfter };
  baseInnings.sort((a, b) => a.innings - b.innings);

  const inningsEnded =
    nextMatch.status !== 'live' ||
    ball.scoreAfter.wickets >= 10 ||
    ball.scoreAfter.legalBalls >= 120 ||
    (ball.innings === 2 && nextMatch.target !== null && ball.scoreAfter.runs >= nextMatch.target);

  let currentBatters: [string, string] | null = null;
  let currentBowler: string | null = ball.bowler;
  let currentPartnership: { runs: number; balls: number } | null = null;

  if (inningsEnded) {
    currentBatters = null;
    currentBowler = nextMatch.status === 'innings_break' ? null : ball.bowler;
    currentPartnership = null;
  } else {
    let nextStriker = ball.batter;
    let nextNonStriker = ball.nonStriker;

    if (ball.wicket.isWicket && ball.scoreAfter.wickets < 10) {
      const seenBatters = new Set(card.batters.map((b) => b.name));
      const squad = getSquadByTeamName(ball.battingTeam);
      const nextIncoming = squad.find((p) => !seenBatters.has(p.name))?.name ?? null;
      const outName = ball.wicket.playerOut ?? ball.batter;
      if (nextIncoming) {
        if (outName === nextNonStriker) {
          nextNonStriker = nextIncoming;
        } else {
          nextStriker = nextIncoming;
        }
      }
    }

    if (ball.runsOffBat % 2 === 1) {
      const tmp = nextStriker;
      nextStriker = nextNonStriker;
      nextNonStriker = tmp;
    }
    if (ball.legalBall && ball.scoreAfter.legalBalls > 0 && ball.scoreAfter.legalBalls % 6 === 0) {
      const tmp = nextStriker;
      nextStriker = nextNonStriker;
      nextNonStriker = tmp;
    }

    currentBatters = [nextStriker, nextNonStriker];
    currentBowler = ball.bowler;

    if (ball.wicket.isWicket) {
      currentPartnership = { runs: 0, balls: 0 };
    } else if (isNewCycle || switchedInnings || !hadPriorBalls || !prevScorecard?.currentPartnership) {
      currentPartnership = { runs: ball.totalRuns, balls: ball.legalBall ? 1 : 0 };
    } else {
      currentPartnership = {
        runs: prevScorecard.currentPartnership.runs + ball.totalRuns,
        balls: prevScorecard.currentPartnership.balls + (ball.legalBall ? 1 : 0),
      };
    }
  }

  let lastWicket: MatchScorecardFacts['lastWicket'] = null;
  if (card.fallOfWickets.length > 0) {
    const fow = card.fallOfWickets[card.fallOfWickets.length - 1]!;
    const outBatter = card.batters.find((b) => b.name === fow.batter);
    const wicketLabel = fow.wicketType ? fow.wicketType.replace('_', ' ') : 'out';
    lastWicket = {
      batter: fow.batter,
      runs: outBatter?.runs ?? 0,
      ballsFaced: outBatter?.ballsFaced ?? 0,
      dismissal: outBatter?.dismissal ?? `${wicketLabel} b ${fow.bowler}`,
      teamScore: `${fow.runs}/${fow.wicketNumber} (${fow.overs})`,
    };
  }

  let requiredRuns: number | null = null;
  let ballsRemaining: number | null = null;
  let requiredRunRate: number | null = null;
  if (nextMatch.target !== null) {
    if (ball.innings === 2) {
      requiredRuns = Math.max(0, nextMatch.target - ball.scoreAfter.runs);
      ballsRemaining = Math.max(0, 120 - ball.scoreAfter.legalBalls);
      if (requiredRuns > 0 && ballsRemaining > 0) {
        requiredRunRate = Number(((requiredRuns * 6) / ballsRemaining).toFixed(2));
      } else if (requiredRuns === 0) {
        requiredRunRate = 0;
      }
    } else if (nextMatch.status === 'innings_break') {
      requiredRuns = nextMatch.target;
      ballsRemaining = 120;
      requiredRunRate = Number(((nextMatch.target * 6) / 120).toFixed(2));
    }
  }

  const card1 = baseInnings.find((i) => i.innings === 1) ?? null;
  const card2 = baseInnings.find((i) => i.innings === 2) ?? null;
  const prevRecent = isNewCycle ? [] : (prevScorecard?.recentBalls ?? []);
  const recentBalls = prevRecent.some((b) => b.seq === ball.seq)
    ? prevRecent
    : [...prevRecent, ball].slice(-18);

  return {
    matchId: nextMatch.id,
    title: nextMatch.title,
    status: nextMatch.status,
    cycle: nextMatch.cycle,
    currentInnings: ball.innings,
    target: nextMatch.target,
    requiredRuns,
    ballsRemaining,
    requiredRunRate,
    currentScore: ball.scoreAfter,
    currentBatters,
    currentBowler,
    currentPartnership,
    lastWicket,
    winProbability: computeClientWinProbability(nextMatch, card1, card2),
    recentBalls,
    innings: baseInnings,
  };
}

export function applySystemEventToScorecard(
  prevScorecard: MatchScorecardFacts | null,
  event: string,
  nextMatch: MatchSummary
): MatchScorecardFacts | null {
  if (!prevScorecard) return null;

  if (event === 'cycle_start') {
    const { battingSquad, bowlingSquad } = getSquadsForInnings(nextMatch.cycle, 1);
    const openingBowler = bowlingSquad.players.find((p) => p.canBowl)?.name ?? null;
    const base: MatchScorecardFacts = {
      matchId: nextMatch.id,
      title: nextMatch.title,
      status: 'live',
      cycle: nextMatch.cycle,
      currentInnings: 1,
      target: null,
      requiredRuns: null,
      ballsRemaining: null,
      requiredRunRate: null,
      currentScore: nextMatch.score,
      currentBatters: [battingSquad.players[0]!.name, battingSquad.players[1]!.name],
      currentBowler: openingBowler,
      currentPartnership: null,
      lastWicket: null,
      recentBalls: [],
      innings: [],
    };
    base.winProbability = computeClientWinProbability(nextMatch, null, null);
    return base;
  }

  const innings = prevScorecard.innings.map(cloneInningsCard);
  const card1 = innings.find((i) => i.innings === 1) ?? null;
  const card2 = innings.find((i) => i.innings === 2) ?? null;

  if (event === 'innings_end') {
    const target = nextMatch.target;
    return {
      ...prevScorecard,
      status: 'innings_break',
      currentInnings: 1,
      target,
      requiredRuns: target,
      ballsRemaining: target !== null ? 120 : null,
      requiredRunRate: target !== null ? Number((target / 20).toFixed(2)) : null,
      currentScore: nextMatch.score,
      currentBatters: null,
      currentBowler: null,
      currentPartnership: null,
      winProbability: computeClientWinProbability(nextMatch, card1, card2),
      innings,
    };
  }

  if (event === 'snapshot' && nextMatch.currentInnings === 2 && nextMatch.score.legalBalls === 0) {
    const { battingSquad, bowlingSquad } = getSquadsForInnings(nextMatch.cycle, 2);
    const openingBowler = bowlingSquad.players.find((p) => p.canBowl)?.name ?? null;
    const target = nextMatch.target;
    return {
      ...prevScorecard,
      status: 'live',
      currentInnings: 2,
      target,
      requiredRuns: target,
      ballsRemaining: target !== null ? 120 : null,
      requiredRunRate: target !== null ? Number((target / 20).toFixed(2)) : null,
      currentScore: nextMatch.score,
      currentBatters: [battingSquad.players[0]!.name, battingSquad.players[1]!.name],
      currentBowler: openingBowler,
      currentPartnership: null,
      lastWicket: null,
      winProbability: computeClientWinProbability(nextMatch, card1, card2),
      innings,
    };
  }

  if (event === 'match_end') {
    return {
      ...prevScorecard,
      status: 'completed',
      currentInnings: 2,
      currentScore: nextMatch.score,
      currentBatters: null,
      currentPartnership: null,
      requiredRuns: nextMatch.target !== null ? Math.max(0, nextMatch.target - nextMatch.score.runs) : null,
      ballsRemaining: Math.max(0, 120 - nextMatch.score.legalBalls),
      requiredRunRate: null,
      winProbability: computeClientWinProbability(nextMatch, card1, card2),
      innings,
    };
  }

  return prevScorecard;
}
