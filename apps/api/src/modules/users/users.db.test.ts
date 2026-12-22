/**
 * Users API (Setup > Users): admin-only access, create / update /
 * activate / deactivate, self and last-admin protection, tenant isolation.
 * Real Nest app + PostgreSQL with the RLS app role. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type { RoleSummary, UserSummary } from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  fieldErrors,
  loginToken,
  startApi,
  TEST_PASSWORD,
  type TenantFixture,
} from '../../test/api-harness';

const owner: Kysely<Database> = createDatabase(getEnv().DATABASE_URL, 2);
const run = randomUUID().slice(0, 8);
const NEW_PASSWORD = 'initial-pass-123';

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;
let adminB: string;

const newEmail = (key: string) => `${key}-${randomUUID().slice(0, 8)}@users-${run}.test`;

async function createUser(
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<UserSummary> {
  const res = await call<UserSummary>(api, '/users', {
    method: 'POST',
    token,
    body: {
      email: newEmail('new'),
      lastName: '山田',
      firstName: '一郎',
      profileId: A.profileIds.get('standard_user'),
      roleId: A.roleId,
      password: NEW_PASSWORD,
      ...overrides,
    },
  });
  if (res.status !== 201) throw new Error(`create failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

const login = (email: string, password: string) =>
  call(api, '/auth/login', { method: 'POST', body: { email, password } });

beforeAll(async () => {
  A = await createTenantFixture(owner, `users-${run}-a`);
  B = await createTenantFixture(owner, `users-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `users-${run}-%`).execute();
  await owner.destroy();
});

describe('access control', () => {
  const someId = '01890a5d-ac96-774b-bcce-b302099a8057';
  const endpoints: [string, string][] = [
    ['GET', '/users'],
    ['POST', '/users'],
    ['PATCH', `/users/${someId}`],
    ['POST', `/users/${someId}/activate`],
    ['POST', `/users/${someId}/deactivate`],
    ['GET', '/roles'],
  ];

  it.each(endpoints)('%s %s without a session → 401', async (method, path) => {
    expect((await call(api, path, { method })).status).toBe(401);
  });

  it.each(endpoints)('%s %s as a standard user → 403', async (method, path) => {
    const res = await call(api, path, { method, token: standardA, body: {} });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      code: 'AUTH_FORBIDDEN',
      message: {
        ja: 'この操作を行う権限がありません。',
        en: 'You do not have permission to do this.',
      },
      details: null,
    });
  });

  it('a standard user cannot create a user (nothing is written)', async () => {
    const email = newEmail('blocked');
    const res = await call(api, '/users', {
      method: 'POST',
      token: standardA,
      body: {
        email,
        lastName: 'x',
        profileId: A.profileIds.get('system_administrator'),
        password: NEW_PASSWORD,
      },
    });
    expect(res.status).toBe(403);
    const row = await owner.selectFrom('users').select('id').where('email', '=', email).execute();
    expect(row).toEqual([]);
  });

  it('403 body carries the message in both languages', async () => {
    const res = await call(api, '/users', { token: standardA, lang: 'en' });
    expect(res.body.message).toEqual({
      ja: 'この操作を行う権限がありません。',
      en: 'You do not have permission to do this.',
    });
  });

  it('takes effect at once when an admin is moved to a non-admin profile', async () => {
    const user = await createUser(adminA, {
      profileId: A.profileIds.get('system_administrator'),
    });
    const token = await loginToken(api, user.email, NEW_PASSWORD);
    expect((await call(api, '/users', { token })).status).toBe(200);

    await call(api, `/users/${user.id}`, {
      method: 'PATCH',
      token: adminA,
      body: { profileId: A.profileIds.get('read_only') },
    });
    expect((await call(api, '/users', { token })).status).toBe(403);
  });
});

describe('GET /users and /roles', () => {
  it('lists only the users of the caller’s tenant', async () => {
    const res = await call<UserSummary[]>(api, '/users', { token: adminA });
    expect(res.status).toBe(200);
    const emails = res.body.map((u) => u.email);
    expect(emails).toContain(A.admin.email);
    expect(emails).toContain(A.standard.email);
    expect(emails).not.toContain(B.admin.email);

    const admin = res.body.find((u) => u.id === A.admin.id)!;
    expect(admin).toMatchObject({
      status: 'active',
      profile: { id: A.profileIds.get('system_administrator'), isAdmin: true },
      role: { id: A.roleId, labelJa: '営業', labelEn: 'Rep' },
    });
    expect(admin.lastLoginAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(admin).not.toHaveProperty('passwordHash');
    expect(JSON.stringify(res.body)).not.toContain('argon2');
  });

  it('lists the tenant’s roles', async () => {
    const res = await call<RoleSummary[]>(api, '/roles', { token: adminA });
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { id: A.roleId, apiName: 'rep', labelJa: '営業', labelEn: 'Rep', parentRoleId: null },
    ]);
  });
});

describe('POST /users', () => {
  it('creates an active user who can log in with the initial password', async () => {
    const email = newEmail('Created');
    const user = await createUser(adminA, { email, locale: 'en' });
    expect(user).toMatchObject({
      email,
      lastName: '山田',
      firstName: '一郎',
      status: 'active',
      locale: 'en',
      lastLoginAt: null,
      profile: { id: A.profileIds.get('standard_user'), isAdmin: false },
      role: { id: A.roleId },
    });

    const row = await owner
      .selectFrom('users')
      .select(['tenant_id', 'password_hash'])
      .where('id', '=', user.id)
      .executeTakeFirstOrThrow();
    expect(row.tenant_id).toBe(A.tenantId);
    expect(row.password_hash).toMatch(/^\$argon2id\$/);

    expect((await login(email.toUpperCase(), NEW_PASSWORD)).status).toBe(200);
  });

  it('duplicate email (any case) → 409 USER_EMAIL_TAKEN', async () => {
    const res = await call(api, '/users', {
      method: 'POST',
      token: adminA,
      body: {
        email: A.standard.email.toUpperCase(),
        lastName: 'x',
        profileId: A.profileIds.get('standard_user'),
        password: NEW_PASSWORD,
      },
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('USER_EMAIL_TAKEN');
  });

  it('validates the body (400 with field errors)', async () => {
    const res = await call(api, '/users', {
      method: 'POST',
      token: adminA,
      lang: 'en',
      body: { email: 'bad', lastName: '', profileId: 'x', password: 'short' },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    const paths = fieldErrors(res.body).map((e) => e.path);
    expect(paths).toEqual(expect.arrayContaining(['email', 'lastName', 'profileId', 'password']));
  });

  it('rejects a profile or role of another tenant (400 FIELD_INVALID_REFERENCE)', async () => {
    const res = await call(api, '/users', {
      method: 'POST',
      token: adminA,
      body: {
        email: newEmail('cross'),
        lastName: 'x',
        profileId: B.profileIds.get('system_administrator'),
        roleId: B.roleId,
        password: NEW_PASSWORD,
      },
    });
    expect(res.status).toBe(400);
    expect(fieldErrors(res.body)).toEqual([
      expect.objectContaining({ path: 'profileId', code: 'FIELD_INVALID_REFERENCE' }),
      expect.objectContaining({ path: 'roleId', code: 'FIELD_INVALID_REFERENCE' }),
    ]);
  });
});

describe('PATCH /users/:id', () => {
  it('updates only the fields that are sent', async () => {
    const user = await createUser(adminA);
    const email = newEmail('renamed');
    const res = await call<UserSummary>(api, `/users/${user.id}`, {
      method: 'PATCH',
      token: adminA,
      body: { email, firstName: '', roleId: null, profileId: A.profileIds.get('read_only') },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: user.id,
      email,
      lastName: '山田',
      firstName: null,
      role: null,
      profile: { id: A.profileIds.get('read_only') },
      status: 'active',
    });
  });

  it('cannot change the caller’s own profile (409)', async () => {
    const res = await call(api, `/users/${A.admin.id}`, {
      method: 'PATCH',
      token: adminA,
      body: { profileId: A.profileIds.get('standard_user') },
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('USER_CANNOT_CHANGE_SELF');
  });

  it('may change the caller’s own name', async () => {
    const res = await call<UserSummary>(api, `/users/${A.admin.id}`, {
      method: 'PATCH',
      token: adminA,
      body: { lastName: 'admin' },
    });
    expect(res.status).toBe(200);
  });

  it('users of another tenant are not found (404), and nothing changes', async () => {
    const res = await call(api, `/users/${B.standard.id}`, {
      method: 'PATCH',
      token: adminA,
      body: { lastName: 'hacked' },
    });
    expect(res.status).toBe(404);
    const row = await owner
      .selectFrom('users')
      .select('last_name')
      .where('id', '=', B.standard.id)
      .executeTakeFirstOrThrow();
    expect(row.last_name).toBe('standard');
  });

  it('a malformed id is 404', async () => {
    expect((await call(api, '/users/not-a-uuid', { method: 'PATCH', token: adminA })).status).toBe(
      404,
    );
  });
});

describe('activate / deactivate', () => {
  it('deactivate: ends the user’s sessions and blocks login; activate: login works again', async () => {
    const user = await createUser(adminA);
    const token = await loginToken(api, user.email, NEW_PASSWORD);
    expect((await call(api, '/auth/me', { token })).status).toBe(200);

    const off = await call<UserSummary>(api, `/users/${user.id}/deactivate`, {
      method: 'POST',
      token: adminA,
    });
    expect(off.status).toBe(200);
    expect(off.body.status).toBe('inactive');

    // The existing session no longer works …
    expect((await call(api, '/auth/me', { token })).status).toBe(401);
    const sessions = await owner
      .selectFrom('sessions')
      .select('id')
      .where('user_id', '=', user.id)
      .execute();
    expect(sessions).toEqual([]);

    // … and POST /auth/login is refused with the generic 401.
    const denied = await login(user.email, NEW_PASSWORD);
    expect(denied.status).toBe(401);
    expect(denied.body.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(denied.setCookie).toEqual([]);

    const on = await call<UserSummary>(api, `/users/${user.id}/activate`, {
      method: 'POST',
      token: adminA,
    });
    expect(on.status).toBe(200);
    expect(on.body.status).toBe('active');
    expect((await login(user.email, NEW_PASSWORD)).status).toBe(200);
  });

  it('activate also clears an admin lock and failed-login lock', async () => {
    const user = await createUser(adminA);
    await owner
      .updateTable('users')
      .set({ status: 'locked', failed_login_count: 3, locked_until: new Date(Date.now() + 60_000) })
      .where('id', '=', user.id)
      .execute();
    expect((await login(user.email, NEW_PASSWORD)).status).toBe(423);

    await call(api, `/users/${user.id}/activate`, { method: 'POST', token: adminA });
    expect((await login(user.email, NEW_PASSWORD)).status).toBe(200);
  });

  it('an admin cannot deactivate themselves (409)', async () => {
    const res = await call(api, `/users/${A.admin.id}/deactivate`, {
      method: 'POST',
      token: adminA,
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('USER_CANNOT_CHANGE_SELF');
  });

  it('the last active admin can never be removed, even by concurrent requests', async () => {
    // Two admins try to deactivate each other at the same moment.
    const second = await createUser(adminA, {
      profileId: A.profileIds.get('system_administrator'),
    });
    const secondToken = await loginToken(api, second.email, NEW_PASSWORD);
    const [r1, r2] = await Promise.all([
      call(api, `/users/${second.id}/deactivate`, { method: 'POST', token: adminA }),
      call(api, `/users/${A.admin.id}/deactivate`, { method: 'POST', token: secondToken }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    // One wins; the other is refused (409 last admin, or 401 when its own
    // session was ended first).
    expect(statuses[0]).toBe(200);
    expect([401, 409]).toContain(statuses[1]);

    const { count } = await owner
      .selectFrom('users as u')
      .innerJoin('profiles as p', 'p.id', 'u.profile_id')
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .where('u.tenant_id', '=', A.tenantId)
      .where('p.is_admin', '=', true)
      .where('u.status', '=', 'active')
      .executeTakeFirstOrThrow();
    expect(Number(count)).toBeGreaterThanOrEqual(1);

    // Restore: the original admin stays active for the other tests.
    await owner
      .updateTable('users')
      .set({ status: 'active' })
      .where('id', '=', A.admin.id)
      .execute();
    adminA = await loginToken(api, A.admin.email, TEST_PASSWORD);
  });

  it('users of another tenant cannot be deactivated (404)', async () => {
    const res = await call(api, `/users/${B.admin.id}/deactivate`, {
      method: 'POST',
      token: adminA,
    });
    expect(res.status).toBe(404);
    expect((await call(api, '/auth/me', { token: adminB })).status).toBe(200);
  });
});
