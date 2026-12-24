import type { DbPool } from '../db/client.js';

export class SimulatorLockRepository {
  constructor(
    private readonly db: DbPool,
    private readonly leaseTtlSeconds = 15
  ) {}

  async tryAcquireOrRenew(matchId: string, holderId: string): Promise<boolean> {
    const cutoffIso = new Date(Date.now() - this.leaseTtlSeconds * 1000).toISOString();
    const { rows } = await this.db.query<{ holder_id: string }>(
      `INSERT INTO simulator_lock (match_id, holder_id, acquired_at, heartbeat_at)
       VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (match_id) DO UPDATE
       SET holder_id = EXCLUDED.holder_id,
           heartbeat_at = NOW(),
           acquired_at = CASE
             WHEN simulator_lock.holder_id = EXCLUDED.holder_id THEN simulator_lock.acquired_at
             ELSE NOW()
           END
       WHERE simulator_lock.holder_id = EXCLUDED.holder_id
          OR simulator_lock.heartbeat_at < $3::timestamptz
       RETURNING holder_id`,
      [matchId, holderId, cutoffIso]
    );
    return rows.length === 1 && rows[0]!.holder_id === holderId;
  }

  async release(matchId: string, holderId: string): Promise<void> {
    await this.db.query(
      'DELETE FROM simulator_lock WHERE match_id = $1 AND holder_id = $2',
      [matchId, holderId]
    );
  }
}
