import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';

/**
 * Kysely database schema. Tables are added here as migrations create them
 * (Milestone 2+). Dynamic record fields live in `records.data` (jsonb).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Database {}

export function createDatabase(connectionString: string): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString, max: 10 }),
    }),
  });
}
