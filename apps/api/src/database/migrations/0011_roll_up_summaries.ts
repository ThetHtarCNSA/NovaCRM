import { type Kysely, sql } from 'kysely';

/**
 * Milestone 5-B: roll-up summary values.
 *
 * - Roll-up values are stored in the master record's `data` (like any other
 *   field), so list views can sort and filter on them. RecordsService keeps
 *   them up to date in the same transaction as every detail write; a
 *   background job (BullMQ) recalculates every master when a roll-up field is
 *   created or its definition changes.
 * - field_definitions.recalc_status / recalc_generation / recalc_error /
 *   recalc_finished_at: state of that background recalculation (roll-up
 *   fields only). Each request for a recalculation increments the
 *   generation; a job of an older generation stops.
 * - Roll-up config gets relationship_field_id (the master-detail field of
 *   the detail object that links it to the master): existing roll-ups get
 *   the first matching master-detail field, and are queued for a full
 *   recalculation (status 'pending').
 * - rollup_pending_recalcs(): the roll-up fields of every tenant whose
 *   recalculation has not finished (the API re-queues them when it starts).
 *   SECURITY DEFINER (RLS would hide other tenants), hardened like the auth
 *   functions of migration 0003; it returns ids only.
 */

const SEARCH_PATH = sql.raw('pg_catalog, public, pg_temp');

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table field_definitions
      add column recalc_status      text,
      add column recalc_generation  integer not null default 0,
      add column recalc_error       text,
      add column recalc_finished_at timestamptz,
      add constraint field_definitions_recalc_status_check check (
        recalc_status in ('pending', 'running', 'ready', 'failed')
        and type = 'roll_up_summary'
        or recalc_status is null
      )
  `.execute(db);

  await sql`
    with chosen as (
      select r.id, (
        select f.id
        from field_definitions f
        where f.tenant_id = r.tenant_id
          and f.object_id = (r.config ->> 'summarized_object_id')::uuid
          and f.type = 'master_detail'
          and f.config ->> 'related_object_id' = r.object_id::text
        order by f.created_at, f.id
        limit 1
      ) as md_id
      from field_definitions r
      where r.type = 'roll_up_summary' and not (r.config ? 'relationship_field_id')
    )
    update field_definitions r
    set config = jsonb_set(r.config, '{relationship_field_id}', to_jsonb(c.md_id::text)),
        recalc_status = 'pending',
        recalc_generation = 1
    from chosen c
    where r.id = c.id and c.md_id is not null
  `.execute(db);
  await sql`
    update field_definitions set recalc_status = 'pending', recalc_generation = 1
    where type = 'roll_up_summary' and recalc_status is null
  `.execute(db);

  await sql`
    create index field_definitions_recalc_pending_idx on field_definitions (tenant_id, id)
    where recalc_status in ('pending', 'running')
  `.execute(db);

  await sql`
    create function rollup_pending_recalcs()
    returns table (tenant_id uuid, field_id uuid, generation integer)
    language sql stable security definer
    set search_path = ${SEARCH_PATH}
    as $$
      select f.tenant_id, f.id, f.recalc_generation
      from public.field_definitions f
      join public.tenants t on t.id = f.tenant_id
      where f.recalc_status in ('pending', 'running')
        and t.status = 'active'
      order by f.tenant_id, f.id
    $$;
  `.execute(db);
  await sql`revoke all on function rollup_pending_recalcs() from public`.execute(db);
  await sql`grant execute on function rollup_pending_recalcs() to novacrm_app_rw`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists rollup_pending_recalcs()`.execute(db);
  await sql`drop index if exists field_definitions_recalc_pending_idx`.execute(db);
  await sql`
    alter table field_definitions
      drop constraint if exists field_definitions_recalc_status_check,
      drop column if exists recalc_finished_at,
      drop column if exists recalc_error,
      drop column if exists recalc_generation,
      drop column if exists recalc_status
  `.execute(db);
}
