/**
 * Runs all pending Kysely migrations (forward-only).
 * Usage: npm run db:migrate
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Migration, type MigrationProvider, Migrator } from 'kysely/migration';
import { getEnv } from '../config/env';
import { createDatabase } from './database';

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

async function main(): Promise<void> {
  const db = createDatabase(getEnv().DATABASE_URL);
  const migrator = new Migrator({
    db,
    provider: new FolderMigrationProvider(path.join(__dirname, 'migrations')),
  });

  const { error, results } = await migrator.migrateToLatest();

  for (const result of results ?? []) {
    const mark = result.status === 'Success' ? 'OK  ' : 'FAIL';
    console.log(`${mark} ${result.migrationName}`);
  }
  if (results?.length === 0) console.log('Database is already up to date.');

  await db.destroy();
  if (error) {
    console.error('Migration failed:', error);
    process.exit(1);
  }
}

void main();
