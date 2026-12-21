import { type Kysely, sql } from 'kysely';

/**
 * Core multi-tenancy tables with PostgreSQL Row-Level Security.
 *
 * Security model:
 * - The migration role (DATABASE_URL) owns every table and function.
 * - The API connects as a separate login role (DATABASE_APP_URL) that is a
 *   member of `novacrm_app_rw`: not superuser, not owner, no BYPASSRLS.
 *   Because it is not the owner, RLS always applies to it.
 * - Every tenant table has a policy `tenant_id = current_tenant_id()`, where
 *   current_tenant_id() reads `app.tenant_id` set per transaction
 *   (see tenant-context.ts). When the setting is missing the policy matches
 *   no rows, so a query without tenant context sees nothing.
 */

/** Tables that carry tenant_id and are isolated by RLS (order = create order). */
const TENANT_TABLES = [
  'profiles',
  'roles',
  'users',
  'object_permissions',
  'field_permissions',
  'sessions',
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- Group role used by the API's login role -------------------------------
  await sql`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'novacrm_app_rw') then
        create role novacrm_app_rw nologin nosuperuser nocreatedb nocreaterole nobypassrls;
      end if;
    end
    $$;
  `.execute(db);
  await sql`grant usage on schema public to novacrm_app_rw`.execute(db);

  // --- Helper functions -------------------------------------------------------
  await sql`
    create or replace function current_tenant_id() returns uuid
    language sql stable
    as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;
  `.execute(db);

  await sql`
    create or replace function set_updated_at() returns trigger
    language plpgsql
    as $$
    begin
      new.updated_at := now();
      return new;
    end
    $$;
  `.execute(db);

  // --- tenants ----------------------------------------------------------------
  await sql`
    create table tenants (
      id          uuid primary key default uuid_generate_v7(),
      name        text not null,
      slug        text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
      status      text not null default 'active' check (status in ('active', 'suspended')),
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now()
    )
  `.execute(db);

  // --- profiles ---------------------------------------------------------------
  await sql`
    create table profiles (
      id          uuid primary key default uuid_generate_v7(),
      tenant_id   uuid not null references tenants (id) on delete cascade,
      api_name    text not null,
      label_ja    text not null,
      label_en    text not null,
      description text,
      is_admin    boolean not null default false,
      is_system   boolean not null default false,
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now(),
      unique (tenant_id, id),
      unique (tenant_id, api_name)
    )
  `.execute(db);

  // --- roles (hierarchy) ------------------------------------------------------
  await sql`
    create table roles (
      id             uuid primary key default uuid_generate_v7(),
      tenant_id      uuid not null references tenants (id) on delete cascade,
      api_name       text not null,
      label_ja       text not null,
      label_en       text not null,
      parent_role_id uuid,
      created_at     timestamptz not null default now(),
      updated_at     timestamptz not null default now(),
      unique (tenant_id, id),
      unique (tenant_id, api_name),
      check (parent_role_id is null or parent_role_id <> id),
      foreign key (tenant_id, parent_role_id) references roles (tenant_id, id)
    )
  `.execute(db);

  // --- users ------------------------------------------------------------------
  await sql`
    create table users (
      id                 uuid primary key default uuid_generate_v7(),
      tenant_id          uuid not null references tenants (id) on delete cascade,
      email              text not null check (email ~ '^[^@\\s]+@[^@\\s]+$'),
      last_name          text not null,
      first_name         text,
      profile_id         uuid not null,
      role_id            uuid,
      password_hash      text,
      status             text not null default 'active'
                         check (status in ('active', 'inactive', 'locked')),
      failed_login_count integer not null default 0 check (failed_login_count >= 0),
      last_login_at      timestamptz,
      locale             text not null default 'ja' check (locale in ('ja', 'en')),
      time_zone          text not null default 'Asia/Tokyo',
      created_at         timestamptz not null default now(),
      updated_at         timestamptz not null default now(),
      unique (tenant_id, id),
      foreign key (tenant_id, profile_id) references profiles (tenant_id, id),
      foreign key (tenant_id, role_id) references roles (tenant_id, id)
    )
  `.execute(db);
  // Email is the login name: unique across the whole system, case-insensitive.
  await sql`create unique index users_email_unique on users (lower(email))`.execute(db);

  // --- object_permissions -----------------------------------------------------
  // object_id references object_definitions, which arrives in Milestone 3
  // (the foreign key is added there).
  await sql`
    create table object_permissions (
      id          uuid primary key default uuid_generate_v7(),
      tenant_id   uuid not null references tenants (id) on delete cascade,
      profile_id  uuid not null,
      object_id   uuid not null,
      can_read    boolean not null default false,
      can_create  boolean not null default false,
      can_edit    boolean not null default false,
      can_delete  boolean not null default false,
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now(),
      unique (tenant_id, profile_id, object_id),
      foreign key (tenant_id, profile_id) references profiles (tenant_id, id) on delete cascade,
      check (can_read or not (can_create or can_edit or can_delete)),
      check (can_edit or not can_delete)
    )
  `.execute(db);

  // --- field_permissions ------------------------------------------------------
  // field_id references field_definitions (Milestone 3 adds the foreign key).
  await sql`
    create table field_permissions (
      id          uuid primary key default uuid_generate_v7(),
      tenant_id   uuid not null references tenants (id) on delete cascade,
      profile_id  uuid not null,
      field_id    uuid not null,
      visible     boolean not null default true,
      read_only   boolean not null default false,
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now(),
      unique (tenant_id, profile_id, field_id),
      foreign key (tenant_id, profile_id) references profiles (tenant_id, id) on delete cascade,
      check (visible or not read_only)
    )
  `.execute(db);

  // --- sessions ---------------------------------------------------------------
  // Only a SHA-256 hash of the session token is stored, never the token itself.
  await sql`
    create table sessions (
      id           uuid primary key default uuid_generate_v7(),
      tenant_id    uuid not null references tenants (id) on delete cascade,
      user_id      uuid not null,
      token_hash   bytea not null unique check (octet_length(token_hash) = 32),
      expires_at   timestamptz not null,
      last_seen_at timestamptz,
      ip_address   text,
      user_agent   text,
      created_at   timestamptz not null default now(),
      updated_at   timestamptz not null default now(),
      foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade
    )
  `.execute(db);
  await sql`create index sessions_user_idx on sessions (tenant_id, user_id)`.execute(db);
  await sql`create index sessions_expires_idx on sessions (expires_at)`.execute(db);

  // --- updated_at triggers, RLS, grants -----------------------------------------
  for (const table of ['tenants', ...TENANT_TABLES]) {
    await sql`
      create trigger ${sql.raw(`${table}_set_updated_at`)}
      before update on ${sql.table(table)}
      for each row execute function set_updated_at()
    `.execute(db);
    await sql`alter table ${sql.table(table)} enable row level security`.execute(db);
  }

  // The API may read its own tenant row only; tenants are created by admin tooling.
  await sql`
    create policy tenant_isolation on tenants
    using (id = current_tenant_id())
    with check (id = current_tenant_id())
  `.execute(db);
  await sql`grant select on tenants to novacrm_app_rw`.execute(db);

  for (const table of TENANT_TABLES) {
    await sql`
      create policy tenant_isolation on ${sql.table(table)}
      using (tenant_id = current_tenant_id())
      with check (tenant_id = current_tenant_id())
    `.execute(db);
    await sql`grant select, insert, update, delete on ${sql.table(table)} to novacrm_app_rw`.execute(
      db,
    );
  }

  // --- Login lookup (bypasses RLS on purpose) ---------------------------------
  // At login the tenant is not known yet, so the API cannot set app.tenant_id.
  // This SECURITY DEFINER function runs as the table owner and returns only
  // the columns needed to verify a password. Users of suspended tenants are
  // not returned. After this, the API switches to withTenant(tenant_id).
  await sql`
    create function auth_find_user_for_login(p_email text)
    returns table (
      user_id            uuid,
      tenant_id          uuid,
      password_hash      text,
      status             text,
      failed_login_count integer
    )
    language sql stable security definer
    set search_path = pg_catalog, pg_temp
    as $$
      select u.id, u.tenant_id, u.password_hash, u.status, u.failed_login_count
      from public.users u
      join public.tenants t on t.id = u.tenant_id
      where lower(u.email) = lower(p_email)
        and t.status = 'active'
    $$;
  `.execute(db);
  await sql`revoke all on function auth_find_user_for_login(text) from public`.execute(db);
  await sql`grant execute on function auth_find_user_for_login(text) to novacrm_app_rw`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists auth_find_user_for_login(text)`.execute(db);
  for (const table of [...TENANT_TABLES].reverse()) {
    await sql`drop table if exists ${sql.table(table)}`.execute(db);
  }
  await sql`drop table if exists tenants`.execute(db);
  await sql`drop function if exists set_updated_at()`.execute(db);
  await sql`drop function if exists current_tenant_id()`.execute(db);
  // The novacrm_app_rw role is cluster-wide and intentionally left in place.
}
