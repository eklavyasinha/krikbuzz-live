export type MatchStatus = 'live' | 'innings_break' | 'completed';
export type PredictionBucket = '0-5' | '6-10' | '11+';
export type UserRole = 'fan' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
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
  teams: [{ name: string; shortName: string }, { name: string; shortName: string }];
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
    type: 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;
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
  commentarySource?: 'ai' | 'fallback' | null;
  commentaryProvider?: string | null;
  commentaryModel?: string | null;
  createdAt: string;
}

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

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  score: ScoreSnapshot;
  extras: { total: number; wides: number; noBalls: number };
  batters: BatterStats[];
  bowlers: BowlerStats[];
  fallOfWickets: Array<{
    wicketNumber: number;
    batter: string;
    runs: number;
    overs: string;
    bowler: string;
    wicketType: string | null;
  }>;
  overTotals: Array<{ over: number; runs: number; wickets: number }>;
  fours: number;
  sixes: number;
}

export interface MatchScorecardFacts {
  matchId: string;
  title: string;
  status: MatchStatus;
  cycle: number;
  currentInnings: 1 | 2;
  target: number | null;
  requiredRuns: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  currentScore: ScoreSnapshot;
  currentBatters: [string, string] | null;
  currentBowler: string | null;
  currentPartnership?: { runs: number; balls: number } | null;
  lastWicket?: {
    batter: string;
    runs: number;
    ballsFaced: number;
    dismissal: string;
    teamScore: string;
  } | null;
  winProbability?: {
    teamA: number;
    teamB: number;
    teamAName: string;
    teamBName: string;
  };
  recentBalls: BallEvent[];
  innings: InningsScorecard[];
}

export interface OpenPredictionWindow {
  cycle: number;
  openInnings: 1 | 2 | null;
  openOver: number | null;
}

export interface PredictionRecord {
  id: string;
  userId?: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  status: 'locked-in' | 'scored' | 'void';
  points: number | null;
  actualRuns?: number | null;
  createdAt: string;
  scoredAt?: string | null;
  optimistic?: boolean;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactCount: number;
  predictions: number;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
  optimistic?: boolean;
}

export interface InningsSummaryRecord {
  id?: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  summary: string;
  highlights: [string, string, string];
  source: 'ai' | 'fallback';
  createdAt?: string;
}
