import { type Kysely, sql } from 'kysely';

/**
 * Milestone 5-A: relationships between records.
 *
 * - records.deleted_at / deleted_by / delete_batch_id: who deleted a record
 *   and when. Every record deleted by one request (the record and its
 *   master-detail details, all levels) shares one delete_batch_id, so a
 *   future undelete can restore them together. The three columns are set
 *   exactly when is_deleted is true (check constraint). Records deleted
 *   before this migration get their updated_at / updated_by and a batch each.
 * - A required lookup must use on_delete = 'restrict' (a required value can
 *   never be cleared); existing required lookups set to 'clear' are switched.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table records
      add column deleted_at      timestamptz,
      add column deleted_by      uuid,
      add column delete_batch_id uuid,
      add foreign key (tenant_id, deleted_by) references users (tenant_id, id)
  `.execute(db);
  await sql`
    update records
    set deleted_at = updated_at, deleted_by = updated_by, delete_batch_id = uuid_generate_v7()
    where is_deleted
  `.execute(db);
  await sql`
    alter table records add constraint records_deleted_state check (
      (is_deleted and deleted_at is not null and deleted_by is not null
        and delete_batch_id is not null)
      or (not is_deleted and deleted_at is null and deleted_by is null
        and delete_batch_id is null)
    )
  `.execute(db);
  await sql`
    create index records_delete_batch_idx on records (tenant_id, delete_batch_id)
    where delete_batch_id is not null
  `.execute(db);

  await sql`
    update field_definitions
    set config = jsonb_set(config, '{on_delete}', '"restrict"')
    where type = 'lookup' and required and coalesce(config ->> 'on_delete', 'clear') <> 'restrict'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Lookups switched to 'restrict' stay so (they are required).
  await sql`drop index if exists records_delete_batch_idx`.execute(db);
  await sql`
    alter table records
      drop constraint if exists records_deleted_state,
      drop column if exists delete_batch_id,
      drop column if exists deleted_by,
      drop column if exists deleted_at
  `.execute(db);
}
