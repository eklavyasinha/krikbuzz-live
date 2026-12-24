import type { DbPool } from '../db/client.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('service:retention');

const KEEP_RECENT_BALLS_WINDOW = 50_000;
const KEEP_RECENT_CYCLES = 2;
const KEEP_CHAT_DAYS = 14;

export class RetentionService {
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly db: DbPool) {}

  async pruneOldHistory(matchId = 'demo'): Promise<{ ballsDeleted: number; chatDeleted: number }> {
    const { rows: matchRows } = await this.db.query<{ cycle: number; last_seq: number }>(
      'SELECT cycle, last_seq FROM matches WHERE id = $1',
      [matchId]
    );
    const match = matchRows[0];
    if (!match) {
      return { ballsDeleted: 0, chatDeleted: 0 };
    }

    const minKeepCycle = Math.max(1, match.cycle - KEEP_RECENT_CYCLES);
    const minKeepSeq = Math.max(0, match.last_seq - KEEP_RECENT_BALLS_WINDOW);

    // Never prune current/previous cycle or recent 50,000 seqs needed for replay
    const ballsRes = await this.db.query(
      `DELETE FROM balls
       WHERE match_id = $1
         AND cycle < $2
         AND seq <= $3`,
      [matchId, minKeepCycle, minKeepSeq]
    );

    const chatCutoff = new Date(Date.now() - KEEP_CHAT_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const chatRes = await this.db.query(
      `DELETE FROM chat_messages
       WHERE match_id = $1 AND created_at < $2::timestamptz`,
      [matchId, chatCutoff]
    );

    if (ballsRes.rowCount > 0 || chatRes.rowCount > 0) {
      log.info('Pruned expired historical records', {
        matchId,
        ballsDeleted: ballsRes.rowCount,
        chatDeleted: chatRes.rowCount,
        minKeepCycle,
        minKeepSeq,
      });
    }

    return { ballsDeleted: ballsRes.rowCount, chatDeleted: chatRes.rowCount };
  }

  startPeriodic(intervalMs = 6 * 60 * 60 * 1000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.pruneOldHistory().catch((err) => {
        log.warn('Periodic retention cleanup failed', { err });
      });
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
