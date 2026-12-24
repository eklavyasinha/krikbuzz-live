import type { DbPool } from '../db/client.js';
import {
  DEMO_MATCH_ID,
  DEMO_MATCH_TITLE,
  DEMO_TEAM_A,
  DEMO_TEAM_B,
} from '../simulator/teams.js';
import {
  buildScoreSnapshot,
  type MatchStatus,
  type MatchSummary,
  type TeamInfo,
} from '../types/match.js';

interface MatchRow {
  id: string;
  title: string;
  status: MatchStatus;
  cycle: number;
  current_innings: 1 | 2;
  team_a: TeamInfo | string;
  team_b: TeamInfo | string;
  target: number | null;
  last_seq: number;
  score_runs: number;
  score_wickets: number;
  score_legal_balls: number;
  updated_at: Date | string;
}

function parseTeam(raw: TeamInfo | string): TeamInfo {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as TeamInfo;
  }
  return raw;
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

function mapMatchRow(row: MatchRow): MatchSummary {
  const teamA = parseTeam(row.team_a);
  const teamB = parseTeam(row.team_b);
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    teams: [
      { name: teamA.name, shortName: teamA.shortName },
      { name: teamB.name, shortName: teamB.shortName },
    ],
    currentInnings: row.current_innings,
    score: buildScoreSnapshot(row.score_runs, row.score_wickets, row.score_legal_balls),
    target: row.target,
    cycle: row.cycle,
    lastSeq: row.last_seq,
    updatedAt: toIsoString(row.updated_at),
  };
}

export class MatchRepository {
  constructor(private readonly db: DbPool) {}

  async ensureDemoMatchSeeded(): Promise<MatchSummary> {
    const teamAJson = JSON.stringify({
      name: DEMO_TEAM_A.name,
      shortName: DEMO_TEAM_A.shortName,
    });
    const teamBJson = JSON.stringify({
      name: DEMO_TEAM_B.name,
      shortName: DEMO_TEAM_B.shortName,
    });

    await this.db.query(
      `INSERT INTO matches (id, title, status, cycle, current_innings, team_a, team_b, target, last_seq, score_runs, score_wickets, score_legal_balls)
       VALUES ($1, $2, 'live', 1, 1, $3::jsonb, $4::jsonb, NULL, 0, 0, 0, 0)
       ON CONFLICT (id) DO NOTHING`,
      [DEMO_MATCH_ID, DEMO_MATCH_TITLE, teamAJson, teamBJson]
    );

    const match = await this.findById(DEMO_MATCH_ID);
    if (!match) {
      throw new Error('Failed to seed demo match');
    }
    return match;
  }

  async listMatches(): Promise<MatchSummary[]> {
    const { rows } = await this.db.query<MatchRow>(
      `SELECT id, title, status, cycle, current_innings, team_a, team_b, target,
              last_seq, score_runs, score_wickets, score_legal_balls, updated_at
       FROM matches
       ORDER BY created_at ASC`
    );
    return rows.map(mapMatchRow);
  }

  async findById(matchId: string): Promise<MatchSummary | null> {
    const { rows } = await this.db.query<MatchRow>(
      `SELECT id, title, status, cycle, current_innings, team_a, team_b, target,
              last_seq, score_runs, score_wickets, score_legal_balls, updated_at
       FROM matches
       WHERE id = $1`,
      [matchId]
    );
    const row = rows[0];
    return row ? mapMatchRow(row) : null;
  }

  async exists(matchId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ id: string }>(
      'SELECT id FROM matches WHERE id = $1',
      [matchId]
    );
    return rows.length > 0;
  }
}
