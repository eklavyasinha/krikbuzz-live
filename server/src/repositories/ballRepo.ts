import { randomUUID } from 'node:crypto';
import type { DbPool } from '../db/client.js';
import {
  buildScoreSnapshot,
  type BallEvent,
  type CommentarySource,
  type ExtrasType,
  type MatchStatus,
} from '../types/match.js';

export const BALLS_PAGE_LIMIT = 500;

interface BallRow {
  seq: number;
  match_id: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ball_in_over: number;
  legal_ball: boolean;
  batter: string;
  non_striker: string;
  bowler: string;
  batting_team: string;
  runs_off_bat: number;
  extras_type: ExtrasType;
  extras_runs: number;
  total_runs: number;
  is_wicket: boolean;
  wicket_type: string | null;
  player_out: string | null;
  score_runs: number;
  score_wickets: number;
  score_legal_balls: number;
  commentary: string | null;
  commentary_source: CommentarySource;
  commentary_provider: string | null;
  commentary_model: string | null;
  created_at: Date | string;
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

function mapBallRow(row: BallRow): BallEvent {
  return {
    type: 'ball',
    seq: row.seq,
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over,
    ballInOver: row.ball_in_over,
    legalBall: row.legal_ball,
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    battingTeam: row.batting_team,
    runsOffBat: row.runs_off_bat,
    extras: {
      type: row.extras_type,
      runs: row.extras_runs,
    },
    totalRuns: row.total_runs,
    wicket: {
      isWicket: row.is_wicket,
      type: row.wicket_type,
      playerOut: row.player_out,
    },
    scoreAfter: buildScoreSnapshot(row.score_runs, row.score_wickets, row.score_legal_balls),
    commentary: row.commentary,
    commentarySource: row.commentary_source,
    commentaryProvider: row.commentary_provider,
    commentaryModel: row.commentary_model,
    createdAt: toIsoString(row.created_at),
  };
}

export interface AppendBallInput {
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
}

export class BallRepository {
  constructor(private readonly db: DbPool) {}

  async appendBallAtomic(input: AppendBallInput): Promise<BallEvent> {
    return this.db.withTransaction(async (tx) => {
      const { rows: matchRows } = await tx.query<{
        last_seq: number;
        status: MatchStatus;
        cycle: number;
        current_innings: 1 | 2;
      }>(
        'SELECT last_seq, status, cycle, current_innings FROM matches WHERE id = $1 FOR UPDATE',
        [input.matchId]
      );

      const currentMatch = matchRows[0];
      if (!currentMatch) {
        throw new Error(`Match ${input.matchId} not found`);
      }

      if (
        currentMatch.status !== 'live' ||
        currentMatch.cycle !== input.cycle ||
        currentMatch.current_innings !== input.innings
      ) {
        throw new Error(
          `STALE_SIMULATOR_STATE: expected live cycle ${currentMatch.cycle} inn ${currentMatch.current_innings}, got cycle ${input.cycle} inn ${input.innings}`
        );
      }

      const { rows: limitRows } = await tx.query<{
        inn_legal_balls: number;
        bowler_legal_balls: number;
        dup_legal_count: number;
      }>(
        `SELECT COUNT(*) FILTER (WHERE legal_ball)::int AS inn_legal_balls,
                COUNT(*) FILTER (WHERE legal_ball AND bowler = $4)::int AS bowler_legal_balls,
                COUNT(*) FILTER (WHERE legal_ball AND score_legal_balls = $5)::int AS dup_legal_count
         FROM balls
         WHERE match_id = $1 AND cycle = $2 AND innings = $3`,
        [input.matchId, input.cycle, input.innings, input.bowler, input.scoreLegalBalls]
      );
      const limits = limitRows[0];
      if (limits && limits.inn_legal_balls >= 120) {
        throw new Error('INNINGS_OVER_LIMIT_REACHED: innings already completed 20.0 overs (120 legal balls)');
      }
      if (input.legalBall && limits && limits.bowler_legal_balls >= 24) {
        throw new Error(`BOWLER_OVER_LIMIT_REACHED: ${input.bowler} already bowled 4.0 overs (24 legal balls)`);
      }
      if (input.legalBall && limits && limits.dup_legal_count > 0) {
        throw new Error(`DUPLICATE_LEGAL_BALL_STATE: legal ball ${input.scoreLegalBalls} already recorded`);
      }

      const nextSeq = currentMatch.last_seq + 1;
      const id = randomUUID();

      const { rows: insertedRows } = await tx.query<BallRow>(
        `INSERT INTO balls (
          id, match_id, seq, cycle, innings, over, ball_in_over, legal_ball,
          batter, non_striker, bowler, batting_team,
          runs_off_bat, extras_type, extras_runs, total_runs,
          is_wicket, wicket_type, player_out,
          score_runs, score_wickets, score_legal_balls,
          commentary, commentary_source, commentary_provider, commentary_model
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12,
          $13, $14, $15, $16,
          $17, $18, $19,
          $20, $21, $22,
          NULL, NULL, NULL, NULL
        )
        RETURNING seq, match_id, cycle, innings, over, ball_in_over, legal_ball,
                  batter, non_striker, bowler, batting_team,
                  runs_off_bat, extras_type, extras_runs, total_runs,
                  is_wicket, wicket_type, player_out,
                  score_runs, score_wickets, score_legal_balls,
                  commentary, commentary_source, commentary_provider, commentary_model, created_at`,
        [
          id,
          input.matchId,
          nextSeq,
          input.cycle,
          input.innings,
          input.over,
          input.ballInOver,
          input.legalBall,
          input.batter,
          input.nonStriker,
          input.bowler,
          input.battingTeam,
          input.runsOffBat,
          input.extrasType,
          input.extrasRuns,
          input.totalRuns,
          input.isWicket,
          input.wicketType,
          input.playerOut,
          input.scoreRuns,
          input.scoreWickets,
          input.scoreLegalBalls,
        ]
      );

      await tx.query(
        `UPDATE matches
         SET last_seq = $2,
             cycle = $3,
             current_innings = $4,
             status = $5,
             target = $6,
             score_runs = $7,
             score_wickets = $8,
             score_legal_balls = $9,
             updated_at = NOW()
         WHERE id = $1`,
        [
          input.matchId,
          nextSeq,
          input.cycle,
          input.innings,
          input.nextMatchStatus,
          input.nextTarget,
          input.scoreRuns,
          input.scoreWickets,
          input.scoreLegalBalls,
        ]
      );

      return mapBallRow(insertedRows[0]!);
    });
  }

  async getBallsSince(
    matchId: string,
    sinceSeq: number,
    limit = BALLS_PAGE_LIMIT
  ): Promise<{ balls: BallEvent[]; lastSeq: number; hasMore: boolean; earliestSeq: number | null }> {
    const safeLimit = Math.min(Math.max(1, limit), BALLS_PAGE_LIMIT);
    const { rows } = await this.db.query<BallRow>(
      `SELECT seq, match_id, cycle, innings, over, ball_in_over, legal_ball,
              batter, non_striker, bowler, batting_team,
              runs_off_bat, extras_type, extras_runs, total_runs,
              is_wicket, wicket_type, player_out,
              score_runs, score_wickets, score_legal_balls,
              commentary, commentary_source, commentary_provider, commentary_model, created_at
       FROM balls
       WHERE match_id = $1 AND seq > $2
       ORDER BY seq ASC
       LIMIT $3`,
      [matchId, sinceSeq, safeLimit + 1]
    );

    const hasMore = rows.length > safeLimit;
    const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
    const balls = pageRows.map(mapBallRow);
    const lastSeq = balls.length > 0 ? balls[balls.length - 1]!.seq : sinceSeq;

    // Report retention boundary when requested cursor precedes retained balls
    let earliestSeq: number | null = null;
    if (balls.length > 0 && balls[0]!.seq > sinceSeq + 1) {
      const { rows: minRows } = await this.db.query<{ min_seq: number | null }>(
        'SELECT MIN(seq)::int AS min_seq FROM balls WHERE match_id = $1',
        [matchId]
      );
      earliestSeq = minRows[0]?.min_seq ?? null;
    }

    return { balls, lastSeq, hasMore, earliestSeq };
  }

  async getLatestBall(matchId: string): Promise<BallEvent | null> {
    const { rows } = await this.db.query<BallRow>(
      `SELECT seq, match_id, cycle, innings, over, ball_in_over, legal_ball,
              batter, non_striker, bowler, batting_team,
              runs_off_bat, extras_type, extras_runs, total_runs,
              is_wicket, wicket_type, player_out,
              score_runs, score_wickets, score_legal_balls,
              commentary, commentary_source, commentary_provider, commentary_model, created_at
       FROM balls
       WHERE match_id = $1
       ORDER BY seq DESC
       LIMIT 1`,
      [matchId]
    );
    return rows[0] ? mapBallRow(rows[0]) : null;
  }

  async getBallsForCycle(matchId: string, cycle: number, maxSeq?: number): Promise<BallEvent[]> {
    const { rows } = maxSeq !== undefined
      ? await this.db.query<BallRow>(
          `SELECT seq, match_id, cycle, innings, over, ball_in_over, legal_ball,
                  batter, non_striker, bowler, batting_team,
                  runs_off_bat, extras_type, extras_runs, total_runs,
                  is_wicket, wicket_type, player_out,
                  score_runs, score_wickets, score_legal_balls,
                  commentary, commentary_source, commentary_provider, commentary_model, created_at
           FROM balls
           WHERE match_id = $1 AND cycle = $2 AND seq <= $3
           ORDER BY seq ASC`,
          [matchId, cycle, maxSeq]
        )
      : await this.db.query<BallRow>(
          `SELECT seq, match_id, cycle, innings, over, ball_in_over, legal_ball,
                  batter, non_striker, bowler, batting_team,
                  runs_off_bat, extras_type, extras_runs, total_runs,
                  is_wicket, wicket_type, player_out,
                  score_runs, score_wickets, score_legal_balls,
                  commentary, commentary_source, commentary_provider, commentary_model, created_at
           FROM balls
           WHERE match_id = $1 AND cycle = $2
           ORDER BY seq ASC`,
          [matchId, cycle]
        );
    return rows.map(mapBallRow);
  }

  async getBallsForCycleInnings(
    matchId: string,
    cycle: number,
    innings: 1 | 2
  ): Promise<BallEvent[]> {
    const { rows } = await this.db.query<BallRow>(
      `SELECT seq, match_id, cycle, innings, over, ball_in_over, legal_ball,
              batter, non_striker, bowler, batting_team,
              runs_off_bat, extras_type, extras_runs, total_runs,
              is_wicket, wicket_type, player_out,
              score_runs, score_wickets, score_legal_balls,
              commentary, commentary_source, commentary_provider, commentary_model, created_at
       FROM balls
       WHERE match_id = $1 AND cycle = $2 AND innings = $3
       ORDER BY seq ASC`,
      [matchId, cycle, innings]
    );
    return rows.map(mapBallRow);
  }

  async updateCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'ai' | 'fallback',
    provider: string | null = null,
    model: string | null = null
  ): Promise<boolean> {
    const res = await this.db.query(
      `UPDATE balls
       SET commentary = $3,
           commentary_source = $4,
           commentary_provider = $5,
           commentary_model = $6
       WHERE match_id = $1 AND seq = $2`,
      [matchId, seq, commentary, source, provider, model]
    );
    return res.rowCount > 0;
  }

  async reconcileStaleNullCommentary(
    matchId: string,
    buildFallback: (ball: BallEvent) => string,
    minAgeMs = 20_000,
    limit = 100
  ): Promise<BallEvent[]> {
    const { rows } = await this.db.query<BallRow>(
      `SELECT seq, match_id, cycle, innings, over, ball_in_over, legal_ball,
              batter, non_striker, bowler, batting_team,
              runs_off_bat, extras_type, extras_runs, total_runs,
              is_wicket, wicket_type, player_out,
              score_runs, score_wickets, score_legal_balls,
              commentary, commentary_source, commentary_provider, commentary_model, created_at
       FROM balls
       WHERE match_id = $1 AND commentary IS NULL
       ORDER BY seq ASC
       LIMIT $2`,
      [matchId, limit]
    );

    const cutoffMs = Date.now() - minAgeMs;
    const updated: BallEvent[] = [];
    for (const row of rows) {
      const mapped = mapBallRow(row);
      if (Date.parse(mapped.createdAt) > cutoffMs) continue;
      const fallbackText = buildFallback(mapped);
      const res = await this.db.query(
        `UPDATE balls
         SET commentary = $3,
             commentary_source = 'fallback',
             commentary_provider = 'fallback',
             commentary_model = NULL
         WHERE match_id = $1 AND seq = $2 AND commentary IS NULL`,
        [matchId, mapped.seq, fallbackText]
      );
      if (res.rowCount > 0) {
        updated.push({
          ...mapped,
          commentary: fallbackText,
          commentarySource: 'fallback',
          commentaryProvider: 'fallback',
          commentaryModel: null,
        });
      }
    }
    return updated;
  }

  async updateMatchTransition(
    matchId: string,
    updates: {
      status: MatchStatus;
      cycle: number;
      currentInnings: 1 | 2;
      target: number | null;
      scoreRuns: number;
      scoreWickets: number;
      scoreLegalBalls: number;
    }
  ): Promise<void> {
    await this.db.query(
      `UPDATE matches
       SET status = $2,
           cycle = $3,
           current_innings = $4,
           target = $5,
           score_runs = $6,
           score_wickets = $7,
           score_legal_balls = $8,
           updated_at = NOW()
       WHERE id = $1`,
      [
        matchId,
        updates.status,
        updates.cycle,
        updates.currentInnings,
        updates.target,
        updates.scoreRuns,
        updates.scoreWickets,
        updates.scoreLegalBalls,
      ]
    );
  }
}
