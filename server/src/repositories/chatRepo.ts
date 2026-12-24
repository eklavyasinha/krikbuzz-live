import { randomUUID } from 'node:crypto';
import type { DbPool } from '../db/client.js';

export type ModerationSource = 'ai' | 'fallback' | 'local';

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

interface ChatRow {
  id: string;
  match_id: string;
  user_id: string;
  name: string;
  text: string;
  created_at: Date | string;
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

function mapChatRow(row: ChatRow): ChatMessageRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    name: row.name,
    text: row.text,
    createdAt: toIsoString(row.created_at),
  };
}

export class ChatRepository {
  constructor(private readonly db: DbPool) {}

  async createMessage(input: {
    matchId: string;
    userId: string;
    text: string;
    moderationSource: ModerationSource;
  }): Promise<ChatMessageRecord> {
    const id = randomUUID();
    const { rows } = await this.db.query<ChatRow>(
      `WITH inserted AS (
         INSERT INTO chat_messages (id, match_id, user_id, text, moderation_source)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, match_id, user_id, text, created_at
       )
       SELECT i.id, i.match_id, i.user_id, u.name, i.text, i.created_at
       FROM inserted i
       JOIN users u ON u.id = i.user_id`,
      [id, input.matchId, input.userId, input.text, input.moderationSource]
    );
    return mapChatRow(rows[0]!);
  }

  async listMessages(input: {
    matchId: string;
    limit: number;
    before?: string;
  }): Promise<ChatMessageRecord[]> {
    const safeLimit = Math.min(Math.max(1, input.limit), 100);

    if (input.before) {
      const isIsoTimestamp = /^\d{4}-\d{2}-\d{2}T/.test(input.before) && !Number.isNaN(Date.parse(input.before));
      if (isIsoTimestamp) {
        const cutoffIso = new Date(Date.parse(input.before)).toISOString();
        const { rows } = await this.db.query<ChatRow>(
          `SELECT id, match_id, user_id, name, text, created_at
           FROM (
             SELECT c.id, c.match_id, c.user_id, u.name, c.text, c.created_at
             FROM chat_messages c
             JOIN users u ON u.id = c.user_id
             WHERE c.match_id = $1 AND c.created_at < $2::timestamptz
             ORDER BY c.created_at DESC, c.id DESC
             LIMIT $3
           ) page
           ORDER BY created_at ASC, id ASC`,
          [input.matchId, cutoffIso, safeLimit]
        );
        return rows.map(mapChatRow);
      }

      // Message-ID cursor: resolve timestamp and ID tuple directly in SQL (missing/expired cursor returns [])
      const { rows } = await this.db.query<ChatRow>(
        `SELECT id, match_id, user_id, name, text, created_at
         FROM (
           SELECT c.id, c.match_id, c.user_id, u.name, c.text, c.created_at
           FROM chat_messages c
           JOIN users u ON u.id = c.user_id
           JOIN chat_messages ref ON ref.id = $2 AND ref.match_id = $1
           WHERE c.match_id = $1
             AND (c.created_at < ref.created_at OR (c.created_at = ref.created_at AND c.id < ref.id))
           ORDER BY c.created_at DESC, c.id DESC
           LIMIT $3
         ) page
         ORDER BY created_at ASC, id ASC`,
        [input.matchId, input.before, safeLimit]
      );
      return rows.map(mapChatRow);
    }

    const { rows } = await this.db.query<ChatRow>(
      `SELECT id, match_id, user_id, name, text, created_at
       FROM (
         SELECT c.id, c.match_id, c.user_id, u.name, c.text, c.created_at
         FROM chat_messages c
         JOIN users u ON u.id = c.user_id
         WHERE c.match_id = $1
         ORDER BY c.created_at DESC, c.id DESC
         LIMIT $2
       ) page
       ORDER BY created_at ASC, id ASC`,
      [input.matchId, safeLimit]
    );
    return rows.map(mapChatRow);
  }
}
