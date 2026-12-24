/**
 * Settings of the Playwright E2E environment: its own PostgreSQL database,
 * Redis database number, job-queue prefix and ports, so E2E runs never write
 * into the development data.
 *
 * Pure (no I/O): used by `db:e2e:reset` (apps/api) and by
 * `apps/web/playwright.config.ts`, which imports this file directly.
 * Callers load the repository-root `.env` into `env` first.
 */

export interface E2eEnvironment {
  /** Owner role URL of the E2E database (migrations, seed, reset). */
  databaseUrl: string;
  /** RLS-restricted app role URL of the E2E database (the E2E API). */
  databaseAppUrl: string;
  redisUrl: string;
  bullmqPrefix: string;
  apiPort: number;
  webPort: number;
  /** Attachment files (relative to the repository root); emptied by db:e2e:reset. */
  storageDir: string;
}

export const E2E_API_PORT = 4100;
export const E2E_WEB_PORT = 3100;
export const E2E_BULLMQ_PREFIX = 'novacrm-e2e';
/** Fixed on purpose: db:e2e:reset deletes this folder. */
export const E2E_STORAGE_DIR = 'storage-e2e';
/** Redis database number of E2E runs when REDIS_URL_E2E is not set (dev uses 0). */
export const E2E_REDIS_DB = 1;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/** Same URL with another database name (`/novacrm` → `/novacrm_e2e`). */
function withDatabaseSuffix(url: string): string {
  const u = new URL(url);
  const name = decodeURIComponent(u.pathname.replace(/^\//, ''));
  u.pathname = `/${encodeURIComponent(`${name}_e2e`)}`;
  return u.toString();
}

/** Same Redis URL with another database number (`redis://host:6379/1`). */
function withRedisDb(url: string, db: number): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

function required(env: Record<string, string | undefined>, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`${key} is not set (see .env.example).`);
  return value;
}

/**
 * The E2E settings from DATABASE_URL_E2E / DATABASE_APP_URL_E2E /
 * REDIS_URL_E2E, or derived from the development values when they are not
 * set (database `<name>_e2e`, Redis database 1).
 */
export function e2eEnvironment(env: Record<string, string | undefined>): E2eEnvironment {
  const databaseUrl =
    env.DATABASE_URL_E2E?.trim() || withDatabaseSuffix(required(env, 'DATABASE_URL'));
  const databaseAppUrl =
    env.DATABASE_APP_URL_E2E?.trim() || withDatabaseSuffix(required(env, 'DATABASE_APP_URL'));
  const redisUrl =
    env.REDIS_URL_E2E?.trim() || withRedisDb(required(env, 'REDIS_URL'), E2E_REDIS_DB);
  return {
    databaseUrl,
    databaseAppUrl,
    redisUrl,
    bullmqPrefix: E2E_BULLMQ_PREFIX,
    apiPort: E2E_API_PORT,
    webPort: E2E_WEB_PORT,
    storageDir: E2E_STORAGE_DIR,
  };
}

/** Database name of a PostgreSQL URL. */
export function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

/**
 * Throws unless the E2E settings are safe to wipe: both database URLs name
 * the same database, whose name ends with `_e2e`, on localhost / 127.0.0.1,
 * and it is not the development database. `db:e2e:reset` DROPs it.
 */
export function assertSafeE2eEnvironment(
  e2e: Pick<E2eEnvironment, 'databaseUrl' | 'databaseAppUrl'>,
  devDatabaseUrl?: string,
): void {
  for (const [key, url] of [
    ['DATABASE_URL_E2E', e2e.databaseUrl],
    ['DATABASE_APP_URL_E2E', e2e.databaseAppUrl],
  ] as const) {
    const u = new URL(url);
    const name = databaseName(url);
    if (!name.endsWith('_e2e')) {
      throw new Error(`${key}: database "${name}" must end with "_e2e".`);
    }
    if (!LOCAL_HOSTS.has(u.hostname)) {
      throw new Error(`${key}: host "${u.hostname}" must be localhost or 127.0.0.1.`);
    }
  }
  const a = new URL(e2e.databaseUrl);
  const b = new URL(e2e.databaseAppUrl);
  if (databaseName(e2e.databaseUrl) !== databaseName(e2e.databaseAppUrl) || a.host !== b.host) {
    throw new Error('DATABASE_URL_E2E and DATABASE_APP_URL_E2E must name the same database.');
  }
  if (devDatabaseUrl) {
    const dev = new URL(devDatabaseUrl);
    if (dev.host === a.host && databaseName(devDatabaseUrl) === databaseName(e2e.databaseUrl)) {
      throw new Error('The E2E database must not be the development database (DATABASE_URL).');
    }
  }
}
