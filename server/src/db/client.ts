import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import type { AppEnv } from '../config/env.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('db');

export interface QueryResult<T extends QueryResultRow = QueryResultRow> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[]
  ): Promise<QueryResult<T>>;
}

export interface DbHealth {
  ok: boolean;
  driver: 'postgres' | 'pglite';
  latencyMs: number;
  error?: string;
}

export interface DbPool extends DbClient {
  readonly driver: 'postgres' | 'pglite';
  withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  ping(timeoutMs?: number): Promise<DbHealth>;
  close(): Promise<void>;
}

function shouldUseSsl(connectionString: string): boolean {
  if (connectionString.includes('sslmode=disable')) return false;
  if (connectionString.includes('localhost') || connectionString.includes('127.0.0.1')) {
    return false;
  }
  return true;
}

class PostgresDbPool implements DbPool {
  readonly driver = 'postgres' as const;
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ssl: shouldUseSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
    });

    this.pool.on('error', (err) => {
      log.error('Unexpected Postgres pool error', { err });
    });
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[]
  ): Promise<QueryResult<T>> {
    const res = await this.pool.query<T>(text, params);
    return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
  }

  async withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const txClient: DbClient = {
        query: async <R extends QueryResultRow = QueryResultRow>(
          text: string,
          params?: unknown[]
        ) => {
          const res = await client.query<R>(text, params);
          return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
        },
      };
      const result = await fn(txClient);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async ping(timeoutMs = 1500): Promise<DbHealth> {
    const started = Date.now();
    try {
      await Promise.race([
        this.pool.query('SELECT 1'),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Database health check timed out')), timeoutMs)
        ),
      ]);
      return { ok: true, driver: 'postgres', latencyMs: Date.now() - started };
    } catch (err) {
      return {
        ok: false,
        driver: 'postgres',
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'Database ping failed',
      };
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class PgliteDbPool implements DbPool {
  readonly driver = 'pglite' as const;
  private readonly ready: Promise<{
    query: <T extends QueryResultRow = QueryResultRow>(
      text: string,
      params?: unknown[]
    ) => Promise<{ rows: T[]; affectedRows?: number }>;
    transaction: <T>(
      fn: (tx: {
        query: <R extends QueryResultRow = QueryResultRow>(
          text: string,
          params?: unknown[]
        ) => Promise<{ rows: R[]; affectedRows?: number }>;
      }) => Promise<T>
    ) => Promise<T>;
    close: () => Promise<void>;
  }>;

  // Serialize writes on PGlite single embedded instance to emulate row locking cleanly
  private txChain: Promise<unknown> = Promise.resolve();

  constructor(dataDir?: string) {
    this.ready = (async () => {
      const { PGlite } = await import('@electric-sql/pglite');
      const instance =
        dataDir && dataDir !== 'memory' ? new PGlite(dataDir) : new PGlite();
      await instance.waitReady;
      return instance as unknown as {
        query: <T extends QueryResultRow = QueryResultRow>(
          text: string,
          params?: unknown[]
        ) => Promise<{ rows: T[]; affectedRows?: number }>;
        transaction: <T>(
          fn: (tx: {
            query: <R extends QueryResultRow = QueryResultRow>(
              text: string,
              params?: unknown[]
            ) => Promise<{ rows: R[]; affectedRows?: number }>;
          }) => Promise<T>
        ) => Promise<T>;
        close: () => Promise<void>;
      };
    })();
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[]
  ): Promise<QueryResult<T>> {
    const db = await this.ready;
    const res = await db.query<T>(text, params);
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  }

  async withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const run = async () => {
      const db = await this.ready;
      return db.transaction(async (pgTx) => {
        const txClient: DbClient = {
          query: async <R extends QueryResultRow = QueryResultRow>(
            text: string,
            params?: unknown[]
          ) => {
            const res = await pgTx.query<R>(text, params);
            return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
          },
        };
        return fn(txClient);
      });
    };

    const next = this.txChain.then(run, run);
    this.txChain = next.catch(() => undefined);
    return next;
  }

  async ping(timeoutMs = 1500): Promise<DbHealth> {
    const started = Date.now();
    try {
      await Promise.race([
        this.query('SELECT 1'),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Database health check timed out')), timeoutMs)
        ),
      ]);
      return { ok: true, driver: 'pglite', latencyMs: Date.now() - started };
    } catch (err) {
      return {
        ok: false,
        driver: 'pglite',
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'Database ping failed',
      };
    }
  }

  async close(): Promise<void> {
    const db = await this.ready;
    await db.close();
  }
}

export function createDbPool(env: Pick<AppEnv, 'resolvedDbDriver' | 'DATABASE_URL' | 'PGLITE_DATA_DIR'>): DbPool {
  if (env.resolvedDbDriver === 'postgres') {
    if (!env.DATABASE_URL) {
      throw new Error('DATABASE_URL is required when resolvedDbDriver is postgres');
    }
    log.info('Connecting to PostgreSQL via DATABASE_URL');
    return new PostgresDbPool(env.DATABASE_URL);
  }

  log.warn(
    'DATABASE_URL not configured — using local PGlite PostgreSQL engine (non-production fallback only)',
    { dataDir: env.PGLITE_DATA_DIR ?? 'memory' }
  );
  return new PgliteDbPool(env.PGLITE_DATA_DIR);
}
