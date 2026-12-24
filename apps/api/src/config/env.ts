import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

// apps/api/{src|dist}/config -> repository root
const REPOSITORY_ROOT = resolve(__dirname, '../../../..');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  /** Owner role: migrations and seed only. */
  DATABASE_URL: z.string().url(),
  /** RLS-restricted app role used by the API at runtime (created by db:migrate). */
  DATABASE_APP_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  /**
   * Key prefix of the background job queues (BullMQ) in Redis. Give each app
   * that shares one Redis but not the database its own prefix (the DB tests
   * use their own), so a worker never runs jobs of another database.
   */
  BULLMQ_PREFIX: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,40}$/)
    .default('novacrm'),
  /** Absolute lifetime of a normal login session (browser-session cookie). */
  SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .positive()
    .max(24 * 30)
    .default(12),
  /** Lifetime of a "remember me" login (persistent cookie with Max-Age). */
  SESSION_REMEMBER_DAYS: z.coerce.number().int().positive().max(365).default(30),
  /**
   * AES-256-GCM key of Text (Encrypted) fields: 32 random bytes, base64.
   * Changing it makes stored encrypted values unreadable.
   */
  ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32 && /^[A-Za-z0-9+/]+={0,2}$/.test(v), {
      message: 'must be 32 random bytes in base64 (see .env.example)',
    }),
  /**
   * Folder of the attachment files (LocalStorageService). A relative path is
   * taken from the repository root.
   */
  STORAGE_DIR: z
    .string()
    .trim()
    .min(1)
    .default('./storage')
    .transform((dir) => resolve(REPOSITORY_ROOT, dir)),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

/** Loads the repository root `.env` (if present) and validates environment variables. */
export function getEnv(): Env {
  if (cached) return cached;

  const rootEnvFile = resolve(REPOSITORY_ROOT, '.env');
  if (existsSync(rootEnvFile)) {
    process.loadEnvFile(rootEnvFile);
  }

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment variables:\n${issues.join('\n')}`);
  }
  cached = parsed.data;
  return cached;
}
