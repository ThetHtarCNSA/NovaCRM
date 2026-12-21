import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Kysely, sql } from 'kysely';
import {
  type Migration,
  type MigrationProvider,
  type MigrationResult,
  Migrator,
} from 'kysely/migration';

/**
 * Loads every `*.ts` / `*.js` file in the migrations folder.
 * Uses file:// URLs so dynamic import works with Windows drive paths
 * (Kysely's FileMigrationProvider fails on `d:\...`).
 */
class FolderMigrationProvider implements MigrationProvider {
  constructor(private readonly folder: string) {}

  async getMigrations(): Promise<Record<string, Migration>> {
    const files = (await readdir(this.folder))
      .filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.d.ts'))
      .sort();
    const migrations: Record<string, Migration> = {};
    for (const file of files) {
      const mod = (await import(pathToFileURL(path.join(this.folder, file)).href)) as Migration;
      migrations[file.replace(/\.(ts|js)$/, '')] = mod;
    }
    return migrations;
  }
}

/** Runs all pending migrations. `db` must be connected as the owner role. */
export async function migrateToLatest<DB>(
  db: Kysely<DB>,
): Promise<{ results: MigrationResult[]; error?: unknown }> {
  const migrator = new Migrator({
    db,
    provider: new FolderMigrationProvider(path.join(__dirname, 'migrations')),
  });
  const { error, results } = await migrator.migrateToLatest();
  return { results: results ?? [], error };
}

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Creates (or updates) the API's login role from DATABASE_APP_URL and makes it
 * a member of `novacrm_app_rw`. The role is never superuser, never owner and
 * never BYPASSRLS, so Row-Level Security always applies to it.
 */
export async function ensureAppLoginRole<DB>(
  ownerDb: Kysely<DB>,
  ownerUrl: string,
  appUrl: string,
): Promise<string> {
  const app = new URL(appUrl);
  const owner = new URL(ownerUrl);
  const roleName = decodeURIComponent(app.username);
  const password = decodeURIComponent(app.password);

  if (!ROLE_NAME.test(roleName)) {
    throw new Error(`DATABASE_APP_URL user "${roleName}" must match ${ROLE_NAME.source}`);
  }
  if (roleName === decodeURIComponent(owner.username)) {
    throw new Error('DATABASE_APP_URL must use a different user than DATABASE_URL (the owner).');
  }
  if (!password) throw new Error('DATABASE_APP_URL must include a password.');

  const { rows } = await sql<{ exists: boolean }>`
    select exists (select 1 from pg_roles where rolname = ${roleName}) as exists
  `.execute(ownerDb);
  const verb = rows[0]?.exists ? 'alter' : 'create';

  // Identifiers/literals are quoted by PostgreSQL itself via format(%I, %L).
  const { rows: stmt } = await sql<{ q: string }>`
    select format(
      '%s role %I with login nosuperuser nocreatedb nocreaterole nobypassrls noreplication inherit password %L',
      ${verb}::text, ${roleName}::text, ${password}::text
    ) as q
  `.execute(ownerDb);
  await sql.raw(stmt[0]!.q).execute(ownerDb);
  await sql`grant novacrm_app_rw to ${sql.id(roleName)}`.execute(ownerDb);
  return roleName;
}
