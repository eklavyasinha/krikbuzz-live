export type MatchStatus = 'live' | 'innings_break' | 'completed';
export type ExtrasType = 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;
export type CommentarySource = 'ai' | 'fallback' | null;

export interface TeamInfo {
  name: string;
  shortName: string;
}

export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
}

export interface MatchSummary {
  id: string;
  title: string;
  status: MatchStatus;
  teams: [TeamInfo, TeamInfo];
  currentInnings: 1 | 2;
  score: ScoreSnapshot;
  target: number | null;
  cycle: number;
  lastSeq: number;
  updatedAt: string;
}

export interface BallEvent {
  type: 'ball';
  seq: number;
  matchId: string;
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
  extras: {
    type: ExtrasType;
    runs: number;
  };
  totalRuns: number;
  wicket: {
    isWicket: boolean;
    type: string | null;
    playerOut: string | null;
  };
  scoreAfter: ScoreSnapshot;
  commentary: string | null;
  commentarySource?: CommentarySource;
  commentaryProvider?: string | null;
  commentaryModel?: string | null;
  createdAt: string;
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballInOver = legalBalls % 6;
  return `${completedOvers}.${ballInOver}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function buildScoreSnapshot(
  runs: number,
  wickets: number,
  legalBalls: number
): ScoreSnapshot {
  return {
    runs,
    wickets,
    overs: formatOvers(legalBalls),
    legalBalls,
    runRate: computeRunRate(runs, legalBalls),
  };
}
