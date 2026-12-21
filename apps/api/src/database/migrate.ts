/**
 * Runs all pending Kysely migrations (forward-only), then creates/updates the
 * RLS-restricted app login role from DATABASE_APP_URL.
 * Usage: npm run db:migrate
 */
import { getEnv } from '../config/env';
import { createDatabase } from './database';
import { ensureAppLoginRole, migrateToLatest } from './migrator';

async function main(): Promise<void> {
  const env = getEnv();
  const db = createDatabase(env.DATABASE_URL);

  try {
    const { error, results } = await migrateToLatest(db);
    for (const result of results) {
      const mark = result.status === 'Success' ? 'OK  ' : 'FAIL';
      console.log(`${mark} ${result.migrationName}`);
    }
    if (error) throw error;
    if (results.length === 0) console.log('Database is already up to date.');

    const role = await ensureAppLoginRole(db, env.DATABASE_URL, env.DATABASE_APP_URL);
    console.log(`OK   app role "${role}" (RLS enforced)`);
  } catch (error) {
    console.error('Migration failed:', error);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}

void main();
