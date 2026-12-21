import { type Kysely, sql } from 'kysely';

/**
 * Milestone 2-D: users & permissions.
 *
 * - object_definitions: the minimal core of the object metadata table, so
 *   object_permissions can reference real objects. Milestone 3 adds the
 *   remaining columns (record name, optional features, deployment status, …)
 *   in a new migration.
 * - object_permissions.object_id now references object_definitions.
 * - auth_find_session(): also returns the user's profile id and whether that
 *   profile is an admin profile, so every request knows its permissions
 *   without another query.
 */

const SEARCH_PATH = sql.raw('pg_catalog, public, pg_temp');

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- object_definitions -------------------------------------------------------
  await sql`
    create table object_definitions (
      id          uuid primary key default uuid_generate_v7(),
      tenant_id   uuid not null references tenants (id) on delete cascade,
      api_name    text not null check (api_name ~ '^[A-Za-z][A-Za-z0-9_]{0,79}$'),
      label_ja    text not null,
      label_en    text not null,
      plural_ja   text not null,
      plural_en   text not null,
      description text,
      is_custom   boolean not null default false,
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now(),
      unique (tenant_id, id),
      unique (tenant_id, api_name),
      check (is_custom = (api_name like '%\\_\\_c'))
    )
  `.execute(db);
  await sql`
    create trigger object_definitions_set_updated_at
    before update on object_definitions
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`alter table object_definitions enable row level security`.execute(db);
  await sql`
    create policy tenant_isolation on object_definitions
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id())
  `.execute(db);
  await sql`grant select, insert, update, delete on object_definitions to novacrm_app_rw`.execute(
    db,
  );

  // --- object_permissions -> object_definitions ---------------------------------
  // No objects existed before this migration, so any row here is an orphan.
  await sql`delete from object_permissions`.execute(db);
  await sql`
    alter table object_permissions
    add constraint object_permissions_object_fk
    foreign key (tenant_id, object_id) references object_definitions (tenant_id, id)
    on delete cascade
  `.execute(db);
  await sql`create index object_permissions_object_idx on object_permissions (tenant_id, object_id)`.execute(
    db,
  );

  // --- auth_find_session(): + profile id and admin flag ---------------------------
  // The return type changes, so the function must be dropped and re-created.
  await sql`drop function auth_find_session(bytea)`.execute(db);
  await sql`
    create function auth_find_session(p_token_hash bytea)
    returns table (
      session_id       uuid,
      tenant_id        uuid,
      user_id          uuid,
      profile_id       uuid,
      profile_is_admin boolean,
      expires_at       timestamptz,
      last_seen_at     timestamptz
    )
    language sql stable security definer
    set search_path = ${SEARCH_PATH}
    as $$
      select s.id, s.tenant_id, s.user_id, p.id, p.is_admin, s.expires_at, s.last_seen_at
      from public.sessions s
      join public.users u on u.tenant_id = s.tenant_id and u.id = s.user_id
      join public.profiles p on p.tenant_id = u.tenant_id and p.id = u.profile_id
      join public.tenants t on t.id = s.tenant_id
      where s.token_hash = p_token_hash
        and s.expires_at > now()
        and u.status = 'active'
        and t.status = 'active'
    $$;
  `.execute(db);
  await sql`revoke all on function auth_find_session(bytea) from public`.execute(db);
  await sql`grant execute on function auth_find_session(bytea) to novacrm_app_rw`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists auth_find_session(bytea)`.execute(db);
  await sql`
    create function auth_find_session(p_token_hash bytea)
    returns table (
      session_id   uuid,
      tenant_id    uuid,
      user_id      uuid,
      expires_at   timestamptz,
      last_seen_at timestamptz
    )
    language sql stable security definer
    set search_path = ${SEARCH_PATH}
    as $$
      select s.id, s.tenant_id, s.user_id, s.expires_at, s.last_seen_at
      from public.sessions s
      join public.users u on u.tenant_id = s.tenant_id and u.id = s.user_id
      join public.tenants t on t.id = s.tenant_id
      where s.token_hash = p_token_hash
        and s.expires_at > now()
        and u.status = 'active'
        and t.status = 'active'
    $$;
  `.execute(db);
  await sql`revoke all on function auth_find_session(bytea) from public`.execute(db);
  await sql`grant execute on function auth_find_session(bytea) to novacrm_app_rw`.execute(db);

  await sql`drop index if exists object_permissions_object_idx`.execute(db);
  await sql`alter table object_permissions drop constraint if exists object_permissions_object_fk`.execute(
    db,
  );
  await sql`drop table if exists object_definitions`.execute(db);
}
