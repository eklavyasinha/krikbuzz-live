import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DbPool } from './client.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('db:migrate');

function resolveMigrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // Works from both server/src/db (tsx) and dist/server/src/db (compiled js)
  const candidates = [
    resolve(here, '../../db/migrations'),
    resolve(here, '../../../server/db/migrations'),
    resolve(process.cwd(), 'server/db/migrations'),
  ];
  return candidates[0]!;
}

async function findMigrationsDir(): Promise<string> {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, '../../db/migrations'),
    resolve(here, '../../../server/db/migrations'),
    resolve(process.cwd(), 'server/db/migrations'),
  ];
  for (const candidate of candidates) {
    try {
      const files = await readdir(candidate);
      if (files.some((f) => f.endsWith('.sql'))) {
        return candidate;
      }
    } catch {
      // Try next candidate
    }
  }
  return resolveMigrationsDir();
}

export async function runMigrations(db: DbPool): Promise<string[]> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const dir = await findMigrationsDir();
  const entries = (await readdir(dir))
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const { rows: appliedRows } = await db.query<{ version: string }>(
    'SELECT version FROM schema_migrations'
  );
  const applied = new Set(appliedRows.map((r) => r.version));
  const newlyApplied: string[] = [];

  for (const filename of entries) {
    if (applied.has(filename)) continue;

    const sql = await readFile(join(dir, filename), 'utf8');
    // Split cleanly or execute inside transaction
    await db.withTransaction(async (tx) => {
      // PGlite/pg support multi-statement execution via simple query,
      // but splitting top-level statements ensures compatibility if params or multiple DDL statements run in tx.query
      const statements = sql
        .split(/;\s*(?:\r?\n|$)/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.split('\n').every((l) => l.trim() === '' || l.trim().startsWith('--')));

      for (const stmt of statements) {
        await tx.query(stmt);
      }

      await tx.query('INSERT INTO schema_migrations (version) VALUES ($1)', [filename]);
    });

    newlyApplied.push(filename);
    log.info('Applied database migration', { version: filename });
  }

  return newlyApplied;
}
