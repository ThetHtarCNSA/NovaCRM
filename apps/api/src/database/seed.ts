/**
 * Seeds demo data (demo tenant, users, standard objects, sample records).
 * Real seed data is added in Milestone 2 once tenant/user tables exist.
 * Usage: npm run db:seed
 */
import { sql } from 'kysely';
import { getEnv } from '../config/env';
import { createDatabase } from './database';

async function main(): Promise<void> {
  const db = createDatabase(getEnv().DATABASE_URL);
  const { rows } = await sql<{ id: string }>`select uuid_generate_v7() as id`.execute(db);
  console.log(`Database reachable (sample uuid v7: ${rows[0]?.id}). Nothing to seed yet.`);
  await db.destroy();
}

void main();
