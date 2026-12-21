import { getEnv } from '../config/env';
import { createDatabase } from '../database/database';
import { ensureAppLoginRole, migrateToLatest } from '../database/migrator';

/**
 * Vitest global setup for `npm run test:db`: brings the database to the
 * latest schema and ensures the RLS-restricted app role exists.
 */
export async function setup(): Promise<void> {
  const env = getEnv();
  const db = createDatabase(env.DATABASE_URL, 1);
  try {
    const { error } = await migrateToLatest(db);
    if (error) throw error;
    await ensureAppLoginRole(db, env.DATABASE_URL, env.DATABASE_APP_URL);
  } finally {
    await db.destroy();
  }
}
