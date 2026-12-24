import { randomUUID } from 'node:crypto';
import type { DbPool } from '../db/client.js';
import { AppError } from '../middleware/errorHandler.js';

export type PredictionBucket = '0-5' | '6-10' | '11+';
export type PredictionStatus = 'locked-in' | 'scored' | 'void';

export interface PredictionRecord {
  id: string;
  userId: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  points: number | null;
  actualRuns: number | null;
  createdAt: string;
  scoredAt: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactCount: number;
  predictions: number;
}

interface PredictionRow {
  id: string;
  user_id: string;
  match_id: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  points: number | null;
  actual_runs: number | null;
  created_at: Date | string;
  scored_at: Date | string | null;
}

interface LeaderboardRow {
  user_id: string;
  name: string;
  points: number;
  exact_count: number;
  predictions: number;
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

function mapPredictionRow(row: PredictionRow): PredictionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over,
    bucket: row.bucket,
    status: row.status,
    points: row.points,
    actualRuns: row.actual_runs,
    createdAt: toIsoString(row.created_at),
    scoredAt: row.scored_at ? toIsoString(row.scored_at) : null,
  };
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scoreBucketPoints(
  predicted: PredictionBucket,
  actual: PredictionBucket
): number {
  if (predicted === actual) return 10;
  if (
    (predicted === '0-5' && actual === '6-10') ||
    (predicted === '6-10' && actual === '0-5') ||
    (predicted === '6-10' && actual === '11+') ||
    (predicted === '11+' && actual === '6-10')
  ) {
    return 3;
  }
  return 0;
}

export interface OpenPredictionWindow {
  cycle: number;
  openInnings: 1 | 2 | null;
  openOver: number | null;
}

export function resolveOpenWindowFromState(input: {
  cycle: number;
  status: 'live' | 'innings_break' | 'completed';
  currentInnings: 1 | 2;
  scoreLegalBalls: number;
  currentOverHasStarted: boolean;
}): OpenPredictionWindow {
  if (input.status === 'completed') {
    return { cycle: input.cycle, openInnings: null, openOver: null };
  }
  if (input.status === 'innings_break') {
    return { cycle: input.cycle, openInnings: 2, openOver: 1 };
  }

  const currentOver = Math.floor(input.scoreLegalBalls / 6) + 1;
  if (currentOver > 20) {
    return input.currentInnings === 1
      ? { cycle: input.cycle, openInnings: 2, openOver: 1 }
      : { cycle: input.cycle, openInnings: null, openOver: null };
  }

  if (!input.currentOverHasStarted) {
    return {
      cycle: input.cycle,
      openInnings: input.currentInnings,
      openOver: currentOver,
    };
  }

  if (currentOver < 20) {
    return {
      cycle: input.cycle,
      openInnings: input.currentInnings,
      openOver: currentOver + 1,
    };
  }

  return input.currentInnings === 1
    ? { cycle: input.cycle, openInnings: 2, openOver: 1 }
    : { cycle: input.cycle, openInnings: null, openOver: null };
}

export class PredictionRepository {
  constructor(private readonly db: DbPool) {}

  async getOpenWindow(matchId: string): Promise<OpenPredictionWindow | null> {
    const { rows } = await this.db.query<{
      cycle: number;
      status: 'live' | 'innings_break' | 'completed';
      current_innings: 1 | 2;
      score_legal_balls: number;
      over_started: boolean;
    }>(
      `SELECT m.cycle,
              m.status,
              m.current_innings,
              m.score_legal_balls,
              EXISTS (
                SELECT 1 FROM balls b
                WHERE b.match_id = m.id
                  AND b.cycle = m.cycle
                  AND b.innings = m.current_innings
                  AND b.over = (FLOOR(m.score_legal_balls / 6)::int + 1)
              ) AS over_started
       FROM matches m
       WHERE m.id = $1`,
      [matchId]
    );
    const row = rows[0];
    if (!row) return null;
    return resolveOpenWindowFromState({
      cycle: row.cycle,
      status: row.status,
      currentInnings: row.current_innings,
      scoreLegalBalls: row.score_legal_balls,
      currentOverHasStarted: row.over_started,
    });
  }

  async createPredictionAtomic(input: {
    userId: string;
    matchId: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord> {
    return this.db.withTransaction(async (tx) => {
      // Lock match row so simulator cannot start the target over concurrently with check
      const { rows: matchRows } = await tx.query<{
        cycle: number;
        status: 'live' | 'innings_break' | 'completed';
        current_innings: 1 | 2;
        score_legal_balls: number;
      }>(
        `SELECT cycle, status, current_innings, score_legal_balls
         FROM matches
         WHERE id = $1
         FOR UPDATE`,
        [input.matchId]
      );

      const match = matchRows[0];
      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${input.matchId}' not found`);
      }

      const currentOver = Math.floor(match.score_legal_balls / 6) + 1;
      const { rows: startedRows } = await tx.query<{ started: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM balls
           WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4
         ) AS started`,
        [input.matchId, match.cycle, match.current_innings, currentOver]
      );

      const open = resolveOpenWindowFromState({
        cycle: match.cycle,
        status: match.status,
        currentInnings: match.current_innings,
        scoreLegalBalls: match.score_legal_balls,
        currentOverHasStarted: Boolean(startedRows[0]?.started),
      });

      if (open.openInnings === null || open.openOver === null) {
        throw new AppError(
          409,
          'PREDICTION_LOCKED',
          'No upcoming over is open for predictions in the current match cycle'
        );
      }

      const requestedIndex = (input.innings - 1) * 20 + input.over;
      const openIndex = (open.openInnings - 1) * 20 + open.openOver;

      if (requestedIndex < openIndex) {
        throw new AppError(
          409,
          'PREDICTION_LOCKED',
          `Over ${input.innings}.${input.over} is already locked or completed`
        );
      }

      if (requestedIndex > openIndex) {
        throw new AppError(
          400,
          'FUTURE_OVER_NOT_OPEN',
          `Only the next upcoming over (Innings ${open.openInnings}, Over ${open.openOver}) is open`
        );
      }

      const id = randomUUID();
      try {
        const { rows } = await tx.query<PredictionRow>(
          `INSERT INTO predictions (
            id, user_id, match_id, cycle, innings, over, bucket, status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'locked-in')
          RETURNING id, user_id, match_id, cycle, innings, over, bucket, status, points, actual_runs, created_at, scored_at`,
          [id, input.userId, input.matchId, match.cycle, input.innings, input.over, input.bucket]
        );
        return mapPredictionRow(rows[0]!);
      } catch (err) {
        const pgErr = err as { code?: string; message?: string };
        if (pgErr.code === '23505' || /unique constraint/i.test(pgErr.message ?? '')) {
          throw new AppError(
            409,
            'DUPLICATE_PREDICTION',
            `You have already submitted a prediction for Innings ${input.innings}, Over ${input.over}`
          );
        }
        throw err;
      }
    });
  }

  async scoreOverAtomic(input: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
  }): Promise<{
    actualRuns: number;
    actualBucket: PredictionBucket;
    results: Array<{ userId: string; points: number }>;
  }> {
    return this.db.withTransaction(async (tx) => {
      const { rows: runsRows } = await tx.query<{ total: number }>(
        `SELECT COALESCE(SUM(total_runs), 0)::int AS total
         FROM balls
         WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4`,
        [input.matchId, input.cycle, input.innings, input.over]
      );
      const actualRuns = runsRows[0]?.total ?? 0;
      const actualBucket = getBucketForRuns(actualRuns);

      const { rows: lockedRows } = await tx.query<{
        id: string;
        user_id: string;
        bucket: PredictionBucket;
      }>(
        `SELECT id, user_id, bucket
         FROM predictions
         WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4 AND status = 'locked-in'
         FOR UPDATE`,
        [input.matchId, input.cycle, input.innings, input.over]
      );

      if (lockedRows.length === 0) {
        return { actualRuns, actualBucket, results: [] };
      }

      const byBucket: Record<PredictionBucket, string[]> = {
        '0-5': [],
        '6-10': [],
        '11+': [],
      };
      const results: Array<{ userId: string; points: number }> = [];

      for (const row of lockedRows) {
        const pts = scoreBucketPoints(row.bucket, actualBucket);
        byBucket[row.bucket].push(row.id);
        results.push({ userId: row.user_id, points: pts });
      }

      // Batch update per bucket (at most 3 queries regardless of user count — zero N+1)
      for (const bucketKey of ['0-5', '6-10', '11+'] as const) {
        const ids = byBucket[bucketKey];
        if (ids.length === 0) continue;
        const pts = scoreBucketPoints(bucketKey, actualBucket);
        await tx.query(
          `UPDATE predictions
           SET status = 'scored',
               points = $2,
               actual_runs = $3,
               scored_at = NOW()
           WHERE id = ANY($1::text[]) AND status = 'locked-in'`,
          [ids, pts, actualRuns]
        );
      }

      return { actualRuns, actualBucket, results };
    });
  }

  async voidUnstartedPredictionsForInnings(input: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    lastStartedOver: number;
  }): Promise<number> {
    const res = await this.db.query(
      `UPDATE predictions
       SET status = 'void',
           points = 0,
           scored_at = NOW()
       WHERE match_id = $1
         AND cycle = $2
         AND innings = $3
         AND over > $4
         AND status = 'locked-in'`,
      [input.matchId, input.cycle, input.innings, input.lastStartedOver]
    );
    return res.rowCount;
  }

  async listUserPredictionsForCycle(
    userId: string,
    matchId: string,
    cycle: number
  ): Promise<PredictionRecord[]> {
    const { rows } = await this.db.query<PredictionRow>(
      `SELECT id, user_id, match_id, cycle, innings, over,
              bucket, status, points, actual_runs, created_at, scored_at
       FROM predictions
       WHERE user_id = $1 AND match_id = $2 AND cycle = $3
       ORDER BY innings ASC, over ASC`,
      [userId, matchId, cycle]
    );
    return rows.map(mapPredictionRow);
  }

  async findPendingSettlementOvers(
    matchId: string
  ): Promise<Array<{ cycle: number; innings: 1 | 2; over: number }>> {
    const { rows } = await this.db.query<{
      cycle: number;
      innings: 1 | 2;
      over: number;
    }>(
      `SELECT DISTINCT p.cycle, p.innings, p.over
       FROM predictions p
       JOIN matches m ON m.id = p.match_id
       WHERE p.match_id = $1
         AND p.status = 'locked-in'
         AND (
           p.cycle < m.cycle
           OR (p.cycle = m.cycle AND p.innings < m.current_innings)
           OR (p.cycle = m.cycle AND p.innings = m.current_innings AND (m.status <> 'live' OR p.over < (FLOOR(m.score_legal_balls / 6)::int + 1)))
         )
       ORDER BY p.cycle ASC, p.innings ASC, p.over ASC`,
      [matchId]
    );
    return rows;
  }

  async countBallsInOver(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number
  ): Promise<number> {
    const { rows } = await this.db.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM balls
       WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4`,
      [matchId, cycle, innings, over]
    );
    return rows[0]?.cnt ?? 0;
  }

  async voidSingleOverPredictions(input: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
  }): Promise<number> {
    const res = await this.db.query(
      `UPDATE predictions
       SET status = 'void',
           points = 0,
           scored_at = NOW()
       WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4 AND status = 'locked-in'`,
      [input.matchId, input.cycle, input.innings, input.over]
    );
    return res.rowCount;
  }

  async getLeaderboard(matchId: string, limit = 100): Promise<LeaderboardEntry[]> {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const { rows } = await this.db.query<LeaderboardRow>(
      `SELECT u.id AS user_id,
              u.name,
              COALESCE(SUM(CASE WHEN p.status = 'scored' THEN p.points ELSE 0 END), 0)::int AS points,
              COALESCE(SUM(CASE WHEN p.status = 'scored' AND p.points = 10 THEN 1 ELSE 0 END), 0)::int AS exact_count,
              COALESCE(SUM(CASE WHEN p.status IN ('scored', 'locked-in') THEN 1 ELSE 0 END), 0)::int AS predictions
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       JOIN matches m ON m.id = p.match_id AND m.cycle = p.cycle
       WHERE p.match_id = $1
       GROUP BY u.id, u.name
       HAVING SUM(CASE WHEN p.status IN ('scored', 'locked-in') THEN 1 ELSE 0 END) > 0
       ORDER BY points DESC,
                exact_count DESC,
                MAX(CASE WHEN p.status = 'scored' AND p.points > 0 THEN p.scored_at ELSE NULL END) ASC NULLS LAST,
                u.name ASC
       LIMIT $2`,
      [matchId, safeLimit]
    );

    return rows.map((row, idx) => ({
      rank: idx + 1,
      userId: row.user_id,
      name: row.name,
      points: Number(row.points),
      exactCount: Number(row.exact_count),
      predictions: Number(row.predictions),
    }));
  }
}
