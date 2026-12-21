import { type Kysely, sql } from 'kysely';

/**
 * Milestone 2-B: login lockout and session lookup.
 *
 * - users.locked_until: temporary lock after too many failed logins
 *   (status = 'locked' stays the permanent, admin-set lock).
 * - auth_find_user_for_login(): now also returns locked_until.
 * - auth_find_session(): resolves a session cookie (token hash) to its tenant
 *   and user before any tenant context exists.
 *
 * Both functions are SECURITY DEFINER (they run as the table owner and so
 * bypass RLS). They are hardened by:
 * - a fixed search_path (pg_temp listed last so temporary tables can never
 *   shadow the real ones) and schema-qualified table names,
 * - EXECUTE revoked from PUBLIC and granted only to the app group role.
 */

const SEARCH_PATH = sql.raw('pg_catalog, public, pg_temp');

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table users add column locked_until timestamptz`.execute(db);

  // The return type changes, so the function must be dropped and re-created.
  await sql`drop function auth_find_user_for_login(text)`.execute(db);
  await sql`
    create function auth_find_user_for_login(p_email text)
    returns table (
      user_id            uuid,
      tenant_id          uuid,
      password_hash      text,
      status             text,
      failed_login_count integer,
      locked_until       timestamptz
    )
    language sql stable security definer
    set search_path = ${SEARCH_PATH}
    as $$
      select u.id, u.tenant_id, u.password_hash, u.status, u.failed_login_count, u.locked_until
      from public.users u
      join public.tenants t on t.id = u.tenant_id
      where lower(u.email) = lower(p_email)
        and t.status = 'active'
    $$;
  `.execute(db);

  // Only valid sessions are returned: not expired, active tenant, active user.
  // (A temporary failed-login lock does not end existing sessions, otherwise
  // anyone could log a user out by typing wrong passwords.)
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

  for (const fn of ['auth_find_user_for_login(text)', 'auth_find_session(bytea)']) {
    await sql`revoke all on function ${sql.raw(fn)} from public`.execute(db);
    await sql`grant execute on function ${sql.raw(fn)} to novacrm_app_rw`.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists auth_find_session(bytea)`.execute(db);
  await sql`drop function if exists auth_find_user_for_login(text)`.execute(db);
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
  await sql`alter table users drop column if exists locked_until`.execute(db);
}
