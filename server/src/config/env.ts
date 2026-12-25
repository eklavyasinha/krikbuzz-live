import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

loadDotenv();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  APP_BASE_URL: z.string().default('http://localhost:4000'),
  DATABASE_URL: z.string().optional().transform((v) => (v && v.trim() !== '' ? v.trim() : undefined)),
  DB_DRIVER: z.enum(['auto', 'postgres', 'pglite']).default('auto'),
  PGLITE_DATA_DIR: z.string().optional(),
  SIMULATOR_TICK_MS: z.coerce.number().int().min(100).max(3000).default(3000),
  SIMULATOR_ENABLED: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().default('7d'),
  RESET_SEED_PASSWORDS: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().optional().transform((v) => (v && !v.startsWith('CHANGE_ME') ? v : undefined)),
  ADMIN_NAME: z.string().default('Match Admin'),
  DEMO_FAN_EMAIL: z.string().email().optional(),
  DEMO_FAN_PASSWORD: z.string().optional().transform((v) => (v && !v.startsWith('CHANGE_ME') ? v : undefined)),
  DEMO_FAN_NAME: z.string().default('Demo Fan'),
  AI_COMMENTARY_PROVIDER: z.enum(['gemini', 'groq', 'openrouter', 'mock', 'disabled']).default('gemini'),
  AI_COMMENTARY_MODELS: z.string().default('gemma-4-26b-a4b-it'),
  AI_GROQ_MODELS: z.string().default('qwen/qwen3.8-27b,allam-2-7b,openai/gpt-oss-120b,openai/gpt-oss-20b'),
  AI_OPENROUTER_MODELS: z
    .string()
    .default('nvidia/nemotron-3.5-lightning:free,nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free,nvidia/nemotron-3.5-super-vl:free'),
  AI_FLASH_COMMENTARY_MODELS: z
    .string()
    .default('gemini-3.5-flash-lite,gemini-3-flash-preview'),
  AI_MODERATION_PROVIDER: z.enum(['gemini', 'mock', 'disabled']).default('gemini'),
  AI_MODERATION_MODEL: z.string().default('gemini-3.1-flash-lite'),
  AI_ASK_PROVIDER: z.enum(['gemini', 'mock', 'disabled']).default('gemini'),
  AI_ASK_MODEL: z.string().default('gemini-3.1-flash-lite'),
  AI_COMMENTARY_RPM: z.coerce.number().int().min(1).max(1000).default(28),
  AI_GROQ_RPM: z.coerce.number().int().min(1).max(1000).default(25),
  AI_OPENROUTER_RPM: z.coerce.number().int().min(1).max(1000).default(18),
  AI_FLASH_COMMENTARY_RPM: z.coerce.number().int().min(1).max(1000).default(14),
  AI_GROQ_COMMENTARY_DAILY_PER_MODEL: z.coerce.number().int().min(0).max(5000).default(80),
  AI_OPENROUTER_DAILY_LIMIT: z.coerce.number().int().min(0).max(5000).default(40),
  AI_FLASH_LITE_DAILY: z.coerce.number().int().min(0).max(5000).default(400),
  AI_FLASH_PREVIEW_DAILY: z.coerce.number().int().min(0).max(5000).default(16),
  AI_COMMENTARY_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(4),
  AI_COMMENTARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(20000).default(10000),
  AI_GROQ_TIMEOUT_MS: z.coerce.number().int().min(500).max(20000).default(8000),
  AI_OPENROUTER_TIMEOUT_MS: z.coerce.number().int().min(500).max(20000).default(8000),
  AI_FLASH_COMMENTARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(20000).default(9000),
  GEMINI_API_KEY: z.string().optional().transform((v) => (v && v.trim() !== '' ? v.trim() : undefined)),
  GROQ_API_KEY: z.string().optional().transform((v) => (v && v.trim() !== '' ? v.trim() : undefined)),
  OPENROUTER_API_KEY: z.string().optional().transform((v) => (v && v.trim() !== '' ? v.trim() : undefined)),
});

export type AppEnv = z.infer<typeof envSchema> & {
  resolvedDbDriver: 'postgres' | 'pglite';
  resolvedJwtSecret: string;
  commentaryModelList: string[];
  groqModelList: string[];
  openRouterModelList: string[];
  flashCommentaryModelList: string[];
};

const DEV_FALLBACK_JWT_SECRET = 'dev-only-jwt-secret-not-for-production-32bytes';

export function loadEnv(overrides?: Partial<Record<string, string | undefined>>): AppEnv {
  const merged = overrides ? { ...process.env, ...overrides } : process.env;
  const parsed = envSchema.safeParse(merged);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const data = parsed.data;
  const resolvedDbDriver: 'postgres' | 'pglite' =
    data.DB_DRIVER === 'postgres'
      ? 'postgres'
      : data.DB_DRIVER === 'pglite'
        ? 'pglite'
        : data.DATABASE_URL
          ? 'postgres'
          : 'pglite';

  if (data.NODE_ENV === 'production' && resolvedDbDriver !== 'postgres') {
    throw new Error(
      'DATABASE_URL is required in production (local PGlite fallback is disabled in production).'
    );
  }

  if (resolvedDbDriver === 'postgres' && !data.DATABASE_URL) {
    throw new Error('DB_DRIVER=postgres requires DATABASE_URL to be set.');
  }

  const rawJwt = data.JWT_SECRET?.trim();
  const isValidCustomJwt = Boolean(rawJwt && !rawJwt.startsWith('CHANGE_ME') && rawJwt.length >= 32);
  if (data.NODE_ENV === 'production' && !isValidCustomJwt) {
    throw new Error('JWT_SECRET (>= 32 chars) is required in production.');
  }
  const resolvedJwtSecret = isValidCustomJwt ? rawJwt! : DEV_FALLBACK_JWT_SECRET;

  const commentaryModelList = data.AI_COMMENTARY_MODELS.split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const groqModelList = data.AI_GROQ_MODELS.split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const openRouterModelList = data.AI_OPENROUTER_MODELS.split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const flashCommentaryModelList = data.AI_FLASH_COMMENTARY_MODELS.split(',')
    .map((m) => m.trim())
    .filter(Boolean);

  return {
    ...data,
    resolvedDbDriver,
    resolvedJwtSecret,
    commentaryModelList: commentaryModelList.length > 0 ? commentaryModelList : ['gemma-4-26b-a4b-it'],
    groqModelList: groqModelList.length > 0 ? groqModelList : ['qwen/qwen3.8-27b', 'allam-2-7b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
    openRouterModelList:
      openRouterModelList.length > 0
        ? openRouterModelList
        : [
            'nvidia/nemotron-3.5-lightning:free',
            'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
            'nvidia/nemotron-3.5-super-vl:free',
          ],
    flashCommentaryModelList,
  };
}
