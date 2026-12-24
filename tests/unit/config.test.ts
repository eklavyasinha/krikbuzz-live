import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../server/src/config/env.js';

describe('Environment configuration', () => {
  it('defaults to pglite locally when DATABASE_URL is absent', () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_URL: undefined,
      DB_DRIVER: 'auto',
      AI_COMMENTARY_MODELS: undefined,
    });
    expect(env.resolvedDbDriver).toBe('pglite');
    expect(env.commentaryModelList).toEqual(['gemma-4-26b-a4b-it', 'gemma-4-31b-it']);
  });

  it('rejects missing DATABASE_URL in production', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        DATABASE_URL: undefined,
        DB_DRIVER: 'auto',
      })
    ).toThrow(/DATABASE_URL is required in production/);
  });

  it('resolves postgres and rejects weak JWT_SECRET in production', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/postgres',
        JWT_SECRET: 'short',
      })
    ).toThrow(/JWT_SECRET/);

    const env = loadEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/postgres',
      JWT_SECRET: 'a-very-strong-production-jwt-secret-32-chars',
    });
    expect(env.resolvedDbDriver).toBe('postgres');
    expect(env.SIMULATOR_TICK_MS).toBe(3000);
  });

  it('enforces simulator tick interval <= 3000ms', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'test',
        SIMULATOR_TICK_MS: '5000',
      })
    ).toThrow();
  });
});
