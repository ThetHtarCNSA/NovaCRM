/**
 * Recreates the E2E database from scratch: DROP + CREATE, migrations, demo
 * seed, and removes the E2E job queues from Redis. Runs before every
 * Playwright run (`npm run test:e2e`), so E2E tests never see data of an
 * earlier run and never touch the development database.
 *
 * Refuses unless the database name ends with `_e2e` and the host is
 * localhost / 127.0.0.1 (assertSafeE2eEnvironment()), and in production.
 * Usage: npm run db:e2e:reset
 */
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { Redis } from 'ioredis';
import { sql } from 'kysely';
import { assertSafeE2eEnvironment, databaseName, e2eEnvironment } from '../config/e2e-env';
import { createDatabase } from './database';

const API_ROOT = resolve(__dirname, '../..');
const ROOT_ENV_FILE = resolve(API_ROOT, '../../.env');

/** Runs a database script of apps/api (migrate / seed) against the E2E database. */
function runScript(script: string, env: NodeJS.ProcessEnv): void {
  const result = spawnSync(process.execPath, ['--import', 'tsx', script], {
    cwd: API_ROOT,
    env,
    stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error(`${script} failed (exit code ${result.status}).`);
}

/** Deletes the E2E job-queue keys (`<prefix>:*`) of the E2E Redis database. */
async function clearQueues(redisUrl: string, prefix: string): Promise<number> {
  const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    let deleted = 0;
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}:*`, 'COUNT', 500);
      cursor = next;
      if (keys.length > 0) deleted += await redis.del(...keys);
    } while (cursor !== '0');
    return deleted;
  } finally {
    redis.disconnect();
  }
}

async function main(): Promise<void> {
  if (existsSync(ROOT_ENV_FILE)) process.loadEnvFile(ROOT_ENV_FILE);
  if (process.env.NODE_ENV === 'production') {
    throw new Error('db:e2e:reset deletes a database; refusing with NODE_ENV=production.');
  }
  const e2e = e2eEnvironment(process.env);
  assertSafeE2eEnvironment(e2e, process.env.DATABASE_URL);
  const name = databaseName(e2e.databaseUrl);

  // DROP / CREATE DATABASE run from the maintenance database of the same server.
  const maintenanceUrl = new URL(e2e.databaseUrl);
  maintenanceUrl.pathname = '/postgres';
  const admin = createDatabase(maintenanceUrl.toString(), 1);
  try {
    // FORCE ends leftover connections (e.g. an E2E API that was not stopped).
    await sql`drop database if exists ${sql.id(name)} with (force)`.execute(admin);
    await sql`create database ${sql.id(name)}`.execute(admin);
  } finally {
    await admin.destroy();
  }
  console.log(`OK   database "${name}" recreated`);

  // The scripts load the root .env too, but never override variables already set.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: e2e.databaseUrl,
    DATABASE_APP_URL: e2e.databaseAppUrl,
    REDIS_URL: e2e.redisUrl,
    BULLMQ_PREFIX: e2e.bullmqPrefix,
    STORAGE_DIR: e2e.storageDir,
  };
  runScript('src/database/migrate.ts', env);
  runScript('src/database/seed.ts', env);

  rmSync(resolve(API_ROOT, '../..', e2e.storageDir), { recursive: true, force: true });
  console.log(`OK   E2E attachment files removed (${e2e.storageDir})`);

  const keys = await clearQueues(e2e.redisUrl, e2e.bullmqPrefix);
  console.log(`OK   E2E job queues cleared (${keys} Redis keys, prefix "${e2e.bullmqPrefix}")`);
}

main().catch((error: unknown) => {
  console.error('E2E database reset failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
