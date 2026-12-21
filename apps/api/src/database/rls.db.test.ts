/**
 * Row-Level Security: proves tenant A cannot read or write tenant B data,
 * even with hand-written SQL, when connected as the API's app role.
 * Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../config/env';
import { createDatabase, type Database } from './database';
import { withTenant } from './tenant-context';

interface Fixture {
  tenantId: string;
  profileId: string;
  userId: string;
  email: string;
}

const env = getEnv();
/** Owner connection: fixture setup/cleanup only (bypasses RLS). */
const owner: Kysely<Database> = createDatabase(env.DATABASE_URL, 2);
/** App connection with a single pooled connection, so context leaks would show. */
const app: Kysely<Database> = createDatabase(env.DATABASE_APP_URL, 1);

const run = randomUUID().slice(0, 8);
let A: Fixture;
let B: Fixture;

async function createTenant(key: string): Promise<Fixture> {
  const tenant = await owner
    .insertInto('tenants')
    .values({ name: `RLS test ${key}`, slug: `rls-${run}-${key}` })
    .returning('id')
    .executeTakeFirstOrThrow();
  const profile = await owner
    .insertInto('profiles')
    .values({ tenant_id: tenant.id, api_name: 'standard_user', label_ja: '標準', label_en: 'Std' })
    .returning('id')
    .executeTakeFirstOrThrow();
  const email = `user-${key}-${run}@rls.test`;
  const user = await owner
    .insertInto('users')
    .values({
      tenant_id: tenant.id,
      email,
      last_name: `User ${key}`,
      profile_id: profile.id,
      password_hash: 'hash',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { tenantId: tenant.id, profileId: profile.id, userId: user.id, email };
}

beforeAll(async () => {
  A = await createTenant('a');
  B = await createTenant('b');
});

afterAll(async () => {
  await owner.deleteFrom('tenants').where('id', 'in', [A.tenantId, B.tenantId]).execute();
  await Promise.all([owner.destroy(), app.destroy()]);
});

describe('app database role', () => {
  it('is not superuser, cannot bypass RLS and owns no tables', async () => {
    const { rows } = await sql<{ rolsuper: boolean; rolbypassrls: boolean; owned: number }>`
      select r.rolsuper, r.rolbypassrls,
        (select count(*)::int from pg_tables t
          where t.schemaname = 'public' and t.tableowner = current_user) as owned
      from pg_roles r where r.rolname = current_user
    `.execute(app);
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, owned: 0 });
  });

  it('cannot switch to the owner role', async () => {
    const ownerRole = decodeURIComponent(new URL(env.DATABASE_URL).username);
    await expect(sql`set role ${sql.id(ownerRole)}`.execute(app)).rejects.toThrow(
      /permission denied/,
    );
  });

  it('has RLS enabled with a policy on every table that has tenant_id', async () => {
    const { rows } = await sql<{ table: string; rls: boolean; policies: number }>`
      select c.relname as table, c.relrowsecurity as rls,
        (select count(*)::int from pg_policies p
          where p.schemaname = 'public' and p.tablename = c.relname) as policies
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relkind = 'r'
        and exists (select 1 from pg_attribute a
                    where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
    `.execute(owner);
    expect(rows.length).toBeGreaterThanOrEqual(6);
    for (const row of rows) {
      expect(row, row.table).toMatchObject({ rls: true });
      expect(row.policies, row.table).toBeGreaterThan(0);
    }
  });
});

describe('without tenant context', () => {
  it('sees no rows at all, even with a direct query', async () => {
    const { rows } = await sql<{ n: number }>`
      select (select count(*) from users)::int
           + (select count(*) from profiles)::int
           + (select count(*) from tenants)::int as n
    `.execute(app);
    expect(rows[0]?.n).toBe(0);
  });

  it('cannot insert rows', async () => {
    await expect(
      app
        .insertInto('profiles')
        .values({ tenant_id: A.tenantId, api_name: 'x', label_ja: 'x', label_en: 'x' })
        .execute(),
    ).rejects.toThrow(/row-level security/);
  });
});

describe('tenant A context', () => {
  it('reads only its own users and tenant', async () => {
    const result = await withTenant(app, A.tenantId, async (trx) => ({
      users: await trx.selectFrom('users').select(['id', 'tenant_id']).execute(),
      tenants: await trx.selectFrom('tenants').select('id').execute(),
    }));
    expect(result.users).toEqual([{ id: A.userId, tenant_id: A.tenantId }]);
    expect(result.tenants).toEqual([{ id: A.tenantId }]);
  });

  it("cannot read tenant B's rows with a direct SQL query", async () => {
    const rows = await withTenant(app, A.tenantId, async (trx) => {
      const { rows } = await sql`
        select * from users where tenant_id = ${B.tenantId} or id = ${B.userId}
      `.execute(trx);
      return rows;
    });
    expect(rows).toEqual([]);
  });

  it("cannot update tenant B's rows", async () => {
    const result = await withTenant(app, A.tenantId, (trx) =>
      trx
        .updateTable('users')
        .set({ last_name: 'hacked' })
        .where('id', '=', B.userId)
        .executeTakeFirst(),
    );
    expect(result.numUpdatedRows).toBe(0n);
    const b = await owner
      .selectFrom('users')
      .select('last_name')
      .where('id', '=', B.userId)
      .executeTakeFirstOrThrow();
    expect(b.last_name).toBe('User b');
  });

  it("cannot delete tenant B's rows", async () => {
    const result = await withTenant(app, A.tenantId, async (trx) => {
      const { numAffectedRows } = await sql`delete from users where id = ${B.userId}`.execute(trx);
      return numAffectedRows;
    });
    expect(result).toBe(0n);
    const b = await owner.selectFrom('users').select('id').where('id', '=', B.userId).execute();
    expect(b).toHaveLength(1);
  });

  it('cannot insert a row for tenant B', async () => {
    await expect(
      withTenant(app, A.tenantId, (trx) =>
        trx
          .insertInto('profiles')
          .values({ tenant_id: B.tenantId, api_name: 'evil', label_ja: 'x', label_en: 'x' })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('cannot move its own row to tenant B', async () => {
    await expect(
      withTenant(app, A.tenantId, (trx) =>
        trx
          .updateTable('users')
          .set({ tenant_id: B.tenantId })
          .where('id', '=', A.userId)
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot reference tenant B's profile from its own user", async () => {
    await expect(
      withTenant(app, A.tenantId, (trx) =>
        trx
          .updateTable('users')
          .set({ profile_id: B.profileId })
          .where('id', '=', A.userId)
          .execute(),
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it('cannot create tenants', async () => {
    await expect(
      withTenant(app, A.tenantId, (trx) =>
        trx
          .insertInto('tenants')
          .values({ name: 'x', slug: `rls-${run}-x` })
          .execute(),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('does not leak the tenant context to the next query on the same connection', async () => {
    await withTenant(app, A.tenantId, (trx) => trx.selectFrom('users').select('id').execute());
    const rows = await app.selectFrom('users').select('id').execute();
    expect(rows).toEqual([]);
  });

  it('can create and change rows of its own tenant', async () => {
    await withTenant(app, A.tenantId, async (trx) => {
      const role = await trx
        .insertInto('roles')
        .values({ tenant_id: A.tenantId, api_name: 'rep', label_ja: '担当', label_en: 'Rep' })
        .returning('id')
        .executeTakeFirstOrThrow();
      const updated = await trx
        .updateTable('users')
        .set({ role_id: role.id })
        .where('id', '=', A.userId)
        .executeTakeFirst();
      expect(updated.numUpdatedRows).toBe(1n);
    });
  });
});

describe('users.email', () => {
  it('is unique across all tenants, ignoring case', async () => {
    await expect(
      owner
        .insertInto('users')
        .values({
          tenant_id: B.tenantId,
          email: A.email.toUpperCase(),
          last_name: 'dup',
          profile_id: B.profileId,
        })
        .execute(),
    ).rejects.toThrow(/users_email_unique/);
  });
});

describe('auth_find_user_for_login()', () => {
  type LoginRow = {
    user_id: string;
    tenant_id: string;
    password_hash: string | null;
    status: string;
    failed_login_count: number;
    locked_until: Date | null;
  };
  const find = async (email: string) =>
    (await sql<LoginRow>`select * from auth_find_user_for_login(${email})`.execute(app)).rows;

  it('finds a user of any tenant without tenant context (case-insensitive)', async () => {
    const rows = await find(B.email.toUpperCase());
    expect(rows).toEqual([
      {
        user_id: B.userId,
        tenant_id: B.tenantId,
        password_hash: 'hash',
        status: 'active',
        failed_login_count: 0,
        locked_until: null,
      },
    ]);
  });

  it('returns only the login columns', async () => {
    const rows = await find(A.email);
    expect(Object.keys(rows[0]!).sort()).toEqual(
      [
        'failed_login_count',
        'locked_until',
        'password_hash',
        'status',
        'tenant_id',
        'user_id',
      ].sort(),
    );
  });

  it('returns nothing for unknown emails or suspended tenants', async () => {
    expect(await find('nobody@rls.test')).toEqual([]);
    await owner
      .updateTable('tenants')
      .set({ status: 'suspended' })
      .where('id', '=', B.tenantId)
      .execute();
    try {
      expect(await find(B.email)).toEqual([]);
    } finally {
      await owner
        .updateTable('tenants')
        .set({ status: 'active' })
        .where('id', '=', B.tenantId)
        .execute();
    }
  });

  it.each(['auth_find_user_for_login', 'auth_find_session'])(
    '%s is SECURITY DEFINER, executable by the app role only, with a fixed search_path',
    async (name) => {
      const { rows } = await sql<{
        public_exec: number;
        app_exec: boolean;
        secdef: boolean;
        config: string[];
      }>`
        select
          (select count(*)::int from aclexplode(p.proacl) a
            where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_exec,
          has_function_privilege('novacrm_app_rw', p.oid, 'EXECUTE') as app_exec,
          p.prosecdef as secdef,
          p.proconfig as config
        from pg_proc p where p.proname = ${name}
      `.execute(owner);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ public_exec: 0, app_exec: true, secdef: true });
      expect(rows[0]?.config).toEqual(['search_path=pg_catalog, public, pg_temp']);
    },
  );
});
