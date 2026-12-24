import { type Kysely, sql } from 'kysely';

/**
 * Milestone 5-D: field history, notes and attachments of records.
 *
 * - record_history: append-only for the app role (select + insert only). Rows
 *   disappear only by cascade, with their record or field; a soft-deleted
 *   record keeps its history, and so does a field whose tracking is turned
 *   off. `seq` gives the order of the rows of one record (its writers hold
 *   the record's row lock).
 * - notes: plain text.
 * - attachments: metadata only; the content is in StorageService under
 *   storage_key.
 * - Tracking is turned off on fields that can never be tracked (formula,
 *   roll-up summary, auto number); the field API refuses it from now on.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table record_history (
      id          uuid primary key default uuid_generate_v7(),
      tenant_id   uuid not null references tenants (id) on delete cascade,
      record_id   uuid not null,
      seq         bigint generated always as identity,
      event       text not null check (event in ('created', 'updated')),
      field_id    uuid,
      old_value   jsonb,
      new_value   jsonb,
      old_display jsonb,
      new_display jsonb,
      changed_by  uuid not null,
      changed_at  timestamptz not null default now(),
      check ((event = 'created') = (field_id is null)),
      foreign key (tenant_id, record_id) references records (tenant_id, id) on delete cascade,
      foreign key (tenant_id, field_id) references field_definitions (tenant_id, id)
        on delete cascade,
      foreign key (tenant_id, changed_by) references users (tenant_id, id)
    )
  `.execute(db);
  await sql`
    create index record_history_record_idx on record_history (tenant_id, record_id, seq desc)
  `.execute(db);
  // For the cascade when a field is deleted.
  await sql`create index record_history_field_idx on record_history (tenant_id, field_id)`.execute(
    db,
  );

  await sql`
    create table notes (
      id         uuid primary key default uuid_generate_v7(),
      tenant_id  uuid not null references tenants (id) on delete cascade,
      record_id  uuid not null,
      title      text not null check (char_length(title) between 1 and 80),
      body       text not null default '' check (char_length(body) <= 32000),
      created_by uuid not null,
      created_at timestamptz not null default now(),
      updated_by uuid not null,
      updated_at timestamptz not null default now(),
      foreign key (tenant_id, record_id) references records (tenant_id, id) on delete cascade,
      foreign key (tenant_id, created_by) references users (tenant_id, id),
      foreign key (tenant_id, updated_by) references users (tenant_id, id)
    )
  `.execute(db);
  await sql`create index notes_record_idx on notes (tenant_id, record_id, id desc)`.execute(db);

  await sql`
    create table attachments (
      id           uuid primary key default uuid_generate_v7(),
      tenant_id    uuid not null references tenants (id) on delete cascade,
      record_id    uuid not null,
      file_name    text not null check (char_length(file_name) between 1 and 255),
      content_type text not null,
      size_bytes   integer not null check (size_bytes between 1 and 10485760),
      storage_key  text not null unique,
      created_by   uuid not null,
      created_at   timestamptz not null default now(),
      foreign key (tenant_id, record_id) references records (tenant_id, id) on delete cascade,
      foreign key (tenant_id, created_by) references users (tenant_id, id)
    )
  `.execute(db);
  await sql`
    create index attachments_record_idx on attachments (tenant_id, record_id, id desc)
  `.execute(db);

  for (const table of ['record_history', 'notes', 'attachments']) {
    const name = sql.table(table);
    await sql`alter table ${name} enable row level security`.execute(db);
    await sql`
      create policy tenant_isolation on ${name}
      using (tenant_id = current_tenant_id())
      with check (tenant_id = current_tenant_id())
    `.execute(db);
  }
  await sql`grant select, insert on record_history to novacrm_app_rw`.execute(db);
  await sql`grant select, insert, update, delete on notes to novacrm_app_rw`.execute(db);
  await sql`grant select, insert, delete on attachments to novacrm_app_rw`.execute(db);

  await sql`
    update field_definitions set track_history = false
    where track_history and type in ('formula', 'roll_up_summary', 'auto_number')
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists attachments`.execute(db);
  await sql`drop table if exists notes`.execute(db);
  await sql`drop table if exists record_history`.execute(db);
}
