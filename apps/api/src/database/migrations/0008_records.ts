import { type Kysely, sql } from 'kysely';

/**
 * Milestone 4-A: record storage (CLAUDE.md §5.3).
 *
 * - records: one table for the records of every object; field values live in
 *   `data` keyed by field api_name. RLS + grants like every tenant table.
 *   There is no updated_at trigger: RecordsService sets updated_at /
 *   updated_by on user changes, so metadata maintenance (a deleted field's
 *   key removed, auto numbers generated for existing records) does not count
 *   as a modification of the record.
 * - field_definitions.auto_number_next: the counter of a custom auto_number
 *   field (the record name's counter is object_definitions.auto_number_next).
 * - Unique / External ID fields get a partial unique expression index on
 *   records (one per field, named records_uq_<field id hex>). A trigger on
 *   field_definitions creates / drops it whenever a field is added, deleted
 *   (also by cascade) or its unique / case_sensitive / external_id setting
 *   changes. The trigger function is SECURITY DEFINER (owned by the migration
 *   owner, which owns `records`): the app role may not run DDL itself. It
 *   only builds DDL from the field row the caller could change under RLS, and
 *   quotes every part with format(%I / %L).
 *   When stored values are already duplicated the trigger raises
 *   unique_violation with constraint = the index name and the duplicated
 *   values (JSON) as detail; the API answers 409 FIELD_DUPLICATE_VALUES.
 * - Existing unique / External ID fields are indexed here (backfill).
 */

/** Helper functions and the trigger of the unique / External ID indexes. */
const UNIQUE_INDEX_FUNCTIONS = [
  sql`
  create function records_unique_index_name(p_field_id uuid) returns text
  language sql immutable
  as $$ select 'records_uq_' || replace(p_field_id::text, '-', '') $$
  `,
  // Key expression of a unique field's value (SQL text; api_name quoted with %L).
  sql`
  create function records_unique_key_expr(p_type text, p_api_name text, p_case_sensitive boolean)
  returns text
  language sql stable
  as $$
    select case
      -- jsonb equality: 1 and 1.0 are the same number.
      when p_type in ('number', 'currency', 'percent') then format('(data -> %L)', p_api_name)
      when p_case_sensitive then format('(data ->> %L)', p_api_name)
      else format('lower(data ->> %L)', p_api_name)
    end
  $$
  `,
  // Creates (or re-creates) / drops the unique index of one field.
  // Not granted to the app role: only the trigger below and this migration call it.
  sql`
  create function records_apply_unique_index(
    p_field_id uuid, p_tenant_id uuid, p_object_id uuid, p_api_name text, p_type text,
    p_indexed boolean, p_case_sensitive boolean
  ) returns void
  language plpgsql security definer
  set search_path = public, pg_temp
  as $$
  declare
    v_index text := records_unique_index_name(p_field_id);
    v_expr text;
    v_dups jsonb;
  begin
    execute format('drop index if exists %I', v_index);
    if not p_indexed then
      return;
    end if;
    v_expr := records_unique_key_expr(p_type, p_api_name, p_case_sensitive);
    -- Blocks record writes until the transaction ends, so no duplicate can
    -- slip in between the check and the index build.
    lock table records in share mode;
    execute format(
      $q$select jsonb_agg(v) from (
           select min(data ->> %L) as v from records
           where tenant_id = %L and object_id = %L and not is_deleted
             and (data ->> %L) is not null
           group by %s having count(*) > 1
           order by 1 limit 5
         ) d$q$,
      p_api_name, p_tenant_id, p_object_id, p_api_name, v_expr
    ) into v_dups;
    if v_dups is not null then
      raise exception 'FIELD_DUPLICATE_VALUES: records of this object hold duplicate values'
        using errcode = 'unique_violation', constraint = v_index, detail = v_dups::text;
    end if;
    execute format(
      'create unique index %I on records (%s)
       where tenant_id = %L and object_id = %L and not is_deleted and (data ->> %L) is not null',
      v_index, v_expr, p_tenant_id, p_object_id, p_api_name
    );
  end
  $$
  `,
  sql`
  create function field_definitions_sync_unique_index() returns trigger
  language plpgsql security definer
  set search_path = public, pg_temp
  as $$
  begin
    if tg_op = 'DELETE' then
      execute format('drop index if exists %I', records_unique_index_name(old.id));
      return old;
    end if;
    if tg_op = 'UPDATE'
       and old."unique" = new."unique"
       and old.case_sensitive = new.case_sensitive
       and old.external_id = new.external_id
       and old.type = new.type then
      return new;
    end if;
    if tg_op = 'INSERT' and not (new."unique" or new.external_id) then
      return new;
    end if;
    perform records_apply_unique_index(
      new.id, new.tenant_id, new.object_id, new.api_name, new.type,
      new."unique" or new.external_id, new.case_sensitive
    );
    return new;
  end
  $$
  `,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- records ---------------------------------------------------------------------------
  await sql`
    create table records (
      id          uuid primary key default uuid_generate_v7(),
      tenant_id   uuid not null references tenants (id) on delete cascade,
      object_id   uuid not null,
      name        text not null,
      owner_id    uuid not null,
      data        jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
      created_by  uuid not null,
      created_at  timestamptz not null default now(),
      updated_by  uuid not null,
      updated_at  timestamptz not null default now(),
      is_deleted  boolean not null default false,
      unique (tenant_id, id),
      foreign key (tenant_id, object_id) references object_definitions (tenant_id, id)
        on delete cascade,
      foreign key (tenant_id, owner_id) references users (tenant_id, id),
      foreign key (tenant_id, created_by) references users (tenant_id, id),
      foreign key (tenant_id, updated_by) references users (tenant_id, id)
    )
  `.execute(db);
  await sql`create index records_data_gin on records using gin (data)`.execute(db);
  await sql`
    create index records_object_created_idx on records (tenant_id, object_id, created_at)
  `.execute(db);
  await sql`create index records_owner_idx on records (tenant_id, owner_id)`.execute(db);

  await sql`alter table records enable row level security`.execute(db);
  await sql`
    create policy tenant_isolation on records
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id())
  `.execute(db);
  await sql`grant select, insert, update, delete on records to novacrm_app_rw`.execute(db);

  // --- auto number counter of custom auto_number fields ----------------------------------
  await sql`
    alter table field_definitions
    add column auto_number_next bigint check (auto_number_next >= 0)
  `.execute(db);
  await sql`
    update field_definitions
    set auto_number_next = coalesce((config ->> 'starting_number')::bigint, 1)
    where type = 'auto_number' and not is_name_field
  `.execute(db);

  // --- unique / External ID indexes -----------------------------------------------------
  for (const statement of UNIQUE_INDEX_FUNCTIONS) await statement.execute(db);
  await sql`
    revoke all on function records_apply_unique_index(uuid, uuid, uuid, text, text, boolean, boolean)
    from public
  `.execute(db);
  await sql`
    create trigger field_definitions_sync_unique_index
    after insert or update or delete on field_definitions
    for each row execute function field_definitions_sync_unique_index()
  `.execute(db);

  // Backfill: fields marked Unique / External ID before this migration.
  await sql`
    select records_apply_unique_index(
      id, tenant_id, object_id, api_name, type, true, case_sensitive
    )
    from field_definitions
    where "unique" or external_id
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists field_definitions_sync_unique_index on field_definitions`.execute(
    db,
  );
  await sql`drop function if exists field_definitions_sync_unique_index()`.execute(db);
  await sql`
    drop function if exists records_apply_unique_index(uuid, uuid, uuid, text, text, boolean, boolean)
  `.execute(db);
  await sql`drop function if exists records_unique_key_expr(text, text, boolean)`.execute(db);
  await sql`drop function if exists records_unique_index_name(uuid)`.execute(db);
  await sql`alter table field_definitions drop column if exists auto_number_next`.execute(db);
  // Drops the per-field unique indexes with it.
  await sql`drop table if exists records`.execute(db);
}
