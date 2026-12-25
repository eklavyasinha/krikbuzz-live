import type { DbPool } from '../db/client.js';

export interface DailyUsageRow {
  usageDate: string;
  provider: string;
  model: string;
  purpose: string;
  attempts: number;
  successes: number;
  rateLimits: number;
  transientErrors: number;
}

export class QuotaRepository {
  constructor(private readonly db: DbPool) {}

  async getUsageForDate(usageDate: string): Promise<DailyUsageRow[]> {
    const res = await this.db.query<{
      usage_date: string;
      provider: string;
      model: string;
      purpose: string;
      attempts: number;
      successes: number;
      rate_limits: number;
      transient_errors: number;
    }>(
      `SELECT usage_date, provider, model, purpose, attempts, successes, rate_limits, transient_errors
       FROM ai_daily_usage
       WHERE usage_date = $1`,
      [usageDate]
    );

    return res.rows.map((r) => ({
      usageDate: r.usage_date,
      provider: r.provider,
      model: r.model,
      purpose: r.purpose,
      attempts: Number(r.attempts),
      successes: Number(r.successes),
      rateLimits: Number(r.rate_limits),
      transientErrors: Number(r.transient_errors),
    }));
  }

  async incrementUsage(entry: {
    usageDate: string;
    provider: string;
    model: string;
    purpose: string;
    attempts?: number;
    successes?: number;
    rateLimits?: number;
    transientErrors?: number;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO ai_daily_usage (
         usage_date, provider, model, purpose,
         attempts, successes, rate_limits, transient_errors, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
       ON CONFLICT (usage_date, provider, model, purpose)
       DO UPDATE SET
         attempts = ai_daily_usage.attempts + EXCLUDED.attempts,
         successes = ai_daily_usage.successes + EXCLUDED.successes,
         rate_limits = ai_daily_usage.rate_limits + EXCLUDED.rate_limits,
         transient_errors = ai_daily_usage.transient_errors + EXCLUDED.transient_errors,
         updated_at = NOW()`,
      [
        entry.usageDate,
        entry.provider,
        entry.model,
        entry.purpose,
        entry.attempts ?? 0,
        entry.successes ?? 0,
        entry.rateLimits ?? 0,
        entry.transientErrors ?? 0,
      ]
    );
  }
}
