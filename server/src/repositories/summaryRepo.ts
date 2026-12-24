import { randomUUID } from 'node:crypto';
import type { DbPool } from '../db/client.js';

export interface InningsSummaryRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  summary: string;
  highlights: [string, string, string];
  source: 'ai' | 'fallback';
  createdAt: string;
}

interface SummaryRow {
  id: string;
  match_id: string;
  cycle: number;
  innings: 1 | 2;
  summary: string;
  highlights: string[] | string;
  source: 'ai' | 'fallback';
  created_at: Date | string;
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

function parseHighlights(raw: string[] | string): [string, string, string] {
  const arr = typeof raw === 'string' ? (JSON.parse(raw) as unknown[]) : raw;
  const normalized = Array.isArray(arr) ? arr.map((x) => String(x).trim()).filter(Boolean) : [];
  while (normalized.length < 3) {
    normalized.push('Additional match stats recorded in the innings scorecard.');
  }
  return [normalized[0]!, normalized[1]!, normalized[2]!];
}

function mapSummaryRow(row: SummaryRow): InningsSummaryRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings,
    summary: row.summary,
    highlights: parseHighlights(row.highlights),
    source: row.source,
    createdAt: toIsoString(row.created_at),
  };
}

export class SummaryRepository {
  constructor(private readonly db: DbPool) {}

  async findByCycle(matchId: string, cycle: number): Promise<InningsSummaryRecord[]> {
    const { rows } = await this.db.query<SummaryRow>(
      `SELECT id, match_id, cycle, innings, summary, highlights, source, created_at
       FROM innings_summaries
       WHERE match_id = $1 AND cycle = $2
       ORDER BY innings ASC`,
      [matchId, cycle]
    );
    return rows.map(mapSummaryRow);
  }

  async findByCycleInnings(
    matchId: string,
    cycle: number,
    innings: 1 | 2
  ): Promise<InningsSummaryRecord | null> {
    const { rows } = await this.db.query<SummaryRow>(
      `SELECT id, match_id, cycle, innings, summary, highlights, source, created_at
       FROM innings_summaries
       WHERE match_id = $1 AND cycle = $2 AND innings = $3
       LIMIT 1`,
      [matchId, cycle, innings]
    );
    return rows[0] ? mapSummaryRow(rows[0]) : null;
  }

  async saveIdempotent(input: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    summary: string;
    highlights: [string, string, string];
    source: 'ai' | 'fallback';
  }): Promise<{ record: InningsSummaryRecord; created: boolean }> {
    const id = randomUUID();
    const { rows } = await this.db.query<SummaryRow>(
      `INSERT INTO innings_summaries (
        id, match_id, cycle, innings, summary, highlights, source
      ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
      ON CONFLICT (match_id, cycle, innings) DO NOTHING
      RETURNING id, match_id, cycle, innings, summary, highlights, source, created_at`,
      [
        id,
        input.matchId,
        input.cycle,
        input.innings,
        input.summary,
        JSON.stringify(input.highlights),
        input.source,
      ]
    );

    if (rows[0]) {
      return { record: mapSummaryRow(rows[0]), created: true };
    }

    const existing = await this.findByCycleInnings(input.matchId, input.cycle, input.innings);
    if (!existing) {
      throw new Error('Failed to load persisted innings summary after conflict');
    }
    return { record: existing, created: false };
  }
}
