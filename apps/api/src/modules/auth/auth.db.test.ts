/**
 * Auth API end to end: real Nest app, real HTTP (fetch), real PostgreSQL
 * with the RLS-restricted app role. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AuthMe } from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { hashPassword } from '../../common/password';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import { hashSessionToken } from './session-cookie';

const PASSWORD = 'correct-horse-battery';
const COOKIE = 'novacrm_sid'; // NODE_ENV=test -> development cookie name

const env = getEnv();
/** Owner connection: fixtures and assertions only (bypasses RLS). */
const owner: Kysely<Database> = createDatabase(env.DATABASE_URL, 2);
const run = randomUUID().slice(0, 8);

let app: INestApplication;
let baseUrl: string;

interface Fixture {
  tenantId: string;
  userId: string;
  email: string;
}
let A: Fixture;
let B: Fixture;

async function createTenant(key: string, passwordHash: string): Promise<Fixture> {
  const tenant = await owner
    .insertInto('tenants')
    .values({ name: `Auth test ${key}`, slug: `auth-${run}-${key}` })
    .returning('id')
    .executeTakeFirstOrThrow();
  const profile = await owner
    .insertInto('profiles')
    .values({
      tenant_id: tenant.id,
      api_name: 'sysadmin',
      label_ja: '管理者',
      label_en: 'Admin',
      is_admin: true,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const role = await owner
    .insertInto('roles')
    .values({ tenant_id: tenant.id, api_name: 'ceo', label_ja: '社長', label_en: 'CEO' })
    .returning('id')
    .executeTakeFirstOrThrow();
  const email = `user-${key}-${run}@auth.test`;
  const user = await owner
    .insertInto('users')
    .values({
      tenant_id: tenant.id,
      email,
      last_name: `User ${key}`,
      first_name: 'Taro',
      profile_id: profile.id,
      role_id: role.id,
      password_hash: passwordHash,
      locale: key === 'b' ? 'en' : 'ja',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { tenantId: tenant.id, userId: user.id, email };
}

// --- HTTP helpers ---------------------------------------------------------------

interface CallOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
  lang?: string;
  contentType?: string;
}

async function call(path: string, opts: CallOptions = {}) {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.cookie = `${COOKIE}=${opts.cookie}`;
  if (opts.lang) headers['accept-language'] = opts.lang;
  const method = opts.method ?? 'GET';
  if (method !== 'GET') headers['content-type'] = opts.contentType ?? 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: (text ? JSON.parse(text) : undefined) as Record<string, unknown> | undefined,
    setCookie: res.headers.getSetCookie(),
  };
}

const login = (
  email: string,
  password: string,
  extra: Partial<CallOptions> & { rememberMe?: boolean } = {},
) =>
  call('/auth/login', {
    method: 'POST',
    body:
      extra.rememberMe === undefined
        ? { email, password }
        : { email, password, rememberMe: extra.rememberMe },
    cookie: extra.cookie,
    lang: extra.lang,
  });

function tokenFrom(setCookie: string[]): string {
  const header = setCookie.find((c) => c.startsWith(`${COOKIE}=`));
  if (!header) throw new Error(`no ${COOKIE} cookie in ${JSON.stringify(setCookie)}`);
  return header.slice(COOKIE.length + 1).split(';')[0]!;
}

const userRow = (id: string) =>
  owner
    .selectFrom('users')
    .select(['failed_login_count', 'locked_until', 'last_login_at', 'status'])
    .where('id', '=', id)
    .executeTakeFirstOrThrow();

const sessionFor = (token: string) =>
  owner
    .selectFrom('sessions')
    .selectAll()
    .where('token_hash', '=', hashSessionToken(token))
    .executeTakeFirst();

// --- Lifecycle --------------------------------------------------------------------

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);
  A = await createTenant('a', passwordHash);
  B = await createTenant('b', passwordHash);

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await app?.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `auth-${run}-%`).execute();
  await owner.destroy();
});

beforeEach(async () => {
  // Every test starts with unlocked, active users.
  await owner
    .updateTable('users')
    .set({ failed_login_count: 0, locked_until: null, status: 'active' })
    .where('id', 'in', [A.userId, B.userId])
    .execute();
});

// --- Tests --------------------------------------------------------------------------

describe('POST /auth/login', () => {
  it('logs in, sets an httpOnly SameSite=Lax session cookie and returns /auth/me data', async () => {
    const res = await login(A.email.toUpperCase(), PASSWORD);
    expect(res.status).toBe(200);
    const me = res.body as unknown as AuthMe;
    expect(me.user).toMatchObject({ id: A.userId, email: A.email, lastName: 'User a' });
    expect(me.tenant.id).toBe(A.tenantId);

    const header = res.setCookie.find((c) => c.startsWith(`${COOKIE}=`))!;
    expect(header).toMatch(/; Path=\/; HttpOnly; SameSite=Lax/);
    expect(header).not.toMatch(/Secure/); // development / test
    expect(header).not.toMatch(/Domain/i);

    const user = await userRow(A.userId);
    expect(user.last_login_at).not.toBeNull();
  });

  it('rememberMe=false (default): browser-session cookie, DB expiry after SESSION_TTL_HOURS', async () => {
    for (const rememberMe of [undefined, false]) {
      const res = await login(A.email, PASSWORD, { rememberMe });
      expect(res.status).toBe(200);
      const header = res.setCookie.find((c) => c.startsWith(`${COOKIE}=`))!;
      expect(header).not.toMatch(/Max-Age/i);
      expect(header).not.toMatch(/Expires/i);

      const session = await sessionFor(tokenFrom(res.setCookie));
      const hours = (session!.expires_at.getTime() - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(env.SESSION_TTL_HOURS - 0.1);
      expect(hours).toBeLessThanOrEqual(env.SESSION_TTL_HOURS);
    }
  });

  it('rememberMe=true: persistent cookie with Max-Age and DB expiry of SESSION_REMEMBER_DAYS', async () => {
    const res = await login(A.email, PASSWORD, { rememberMe: true });
    expect(res.status).toBe(200);
    const header = res.setCookie.find((c) => c.startsWith(`${COOKIE}=`))!;
    expect(header).toContain(`Max-Age=${env.SESSION_REMEMBER_DAYS * 86_400}`);

    const session = await sessionFor(tokenFrom(res.setCookie));
    const days = (session!.expires_at.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(env.SESSION_REMEMBER_DAYS - 0.01);
    expect(days).toBeLessThanOrEqual(env.SESSION_REMEMBER_DAYS);
  });

  it('stores only the SHA-256 hash of the token', async () => {
    const res = await login(A.email, PASSWORD);
    const token = tokenFrom(res.setCookie);
    const session = await sessionFor(token);
    expect(session).toBeDefined();
    expect(session!.token_hash.toString('utf8')).not.toContain(token);
    expect(session!.tenant_id).toBe(A.tenantId);
  });

  it('wrong password: 401 with a ja (default) or en message and counts the failure', async () => {
    const ja = await login(A.email, 'wrong-password');
    expect(ja.status).toBe(401);
    expect(ja.body).toEqual({
      code: 'AUTH_INVALID_CREDENTIALS',
      message: {
        ja: 'メールアドレスまたはパスワードが正しくありません。',
        en: 'Invalid email or password.',
      },
      details: null,
    });
    expect(ja.setCookie).toEqual([]);

    // Both languages are always in the body, whatever Accept-Language says.
    const en = await login(A.email, 'wrong-password', { lang: 'en-US,en;q=0.9' });
    expect(en.body).toEqual(ja.body);
    expect((await userRow(A.userId)).failed_login_count).toBe(2);
  });

  it('unknown email: the same 401 as a wrong password', async () => {
    const res = await login(`nobody-${run}@auth.test`, PASSWORD);
    expect(res.status).toBe(401);
    expect(res.body?.code).toBe('AUTH_INVALID_CREDENTIALS');
  });

  it('a successful login resets the failure counter', async () => {
    await login(A.email, 'wrong-password');
    await login(A.email, 'wrong-password');
    expect((await login(A.email, PASSWORD)).status).toBe(200);
    expect((await userRow(A.userId)).failed_login_count).toBe(0);
  });

  it('locks the account for 15 minutes after 5 failed logins (423)', async () => {
    for (let i = 1; i <= 4; i++) {
      expect((await login(A.email, 'wrong-password')).status).toBe(401);
    }
    const fifth = await login(A.email, 'wrong-password');
    expect(fifth.status).toBe(423);
    expect(fifth.body).toEqual({
      code: 'AUTH_ACCOUNT_LOCKED',
      message: {
        ja: 'アカウントがロックされています。15分後に再試行するか、管理者に連絡してください。',
        en: 'Your account is locked. Try again in 15 minutes or contact your administrator.',
      },
      details: null,
    });

    const locked = await userRow(A.userId);
    expect(locked.failed_login_count).toBe(0);
    const minutes = (locked.locked_until!.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14.5);
    expect(minutes).toBeLessThanOrEqual(15.1);

    // Even the correct password is refused while locked.
    const correct = await login(A.email, PASSWORD, { lang: 'en' });
    expect(correct.status).toBe(423);
    expect(correct.body?.code).toBe('AUTH_ACCOUNT_LOCKED');
    expect(correct.setCookie).toEqual([]);

    // When the lock has expired, the correct password works again.
    await owner
      .updateTable('users')
      .set({ locked_until: new Date(Date.now() - 1000) })
      .where('id', '=', A.userId)
      .execute();
    expect((await login(A.email, PASSWORD)).status).toBe(200);
    const after = await userRow(A.userId);
    expect(after.locked_until).toBeNull();
    expect(after.failed_login_count).toBe(0);
  });

  it('counts concurrent failed logins atomically', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => login(A.email, 'wrong-password')),
    );
    expect(results.filter((r) => r.status === 423).length).toBeGreaterThanOrEqual(1);
    expect((await userRow(A.userId)).locked_until).not.toBeNull();
  });

  it('admin lock (status=locked): 423 asking to contact the administrator, no waiting time', async () => {
    const before = await login(A.email, PASSWORD);
    const oldToken = tokenFrom(before.setCookie);
    await owner.updateTable('users').set({ status: 'locked' }).where('id', '=', A.userId).execute();

    const ja = await login(A.email, PASSWORD);
    expect(ja.status).toBe(423);
    expect(ja.body).toEqual({
      code: 'AUTH_ACCOUNT_LOCKED_BY_ADMIN',
      message: {
        ja: 'アカウントがロックされています。管理者に連絡してください。',
        en: 'Your account is locked. Please contact your administrator.',
      },
      details: null,
    });
    const en = await login(A.email, 'wrong-password', { lang: 'en' });
    expect(en.status).toBe(423);
    expect(en.body?.code).toBe('AUTH_ACCOUNT_LOCKED_BY_ADMIN');
    // Failures are not counted against an admin-locked account.
    expect((await userRow(A.userId)).failed_login_count).toBe(0);

    // Existing sessions stop working as soon as the admin locks the user.
    expect((await call('/auth/me', { cookie: oldToken })).status).toBe(401);
  });

  it('inactive users get the generic 401', async () => {
    await owner
      .updateTable('users')
      .set({ status: 'inactive' })
      .where('id', '=', A.userId)
      .execute();
    const res = await login(A.email, PASSWORD);
    expect(res.status).toBe(401);
    expect(res.body?.code).toBe('AUTH_INVALID_CREDENTIALS');
  });

  it('always issues a new token and revokes the one the client sent (no session fixation)', async () => {
    const first = tokenFrom((await login(A.email, PASSWORD)).setCookie);
    const second = tokenFrom((await login(A.email, PASSWORD, { cookie: first })).setCookie);
    expect(second).not.toBe(first);
    expect(await sessionFor(first)).toBeUndefined();
    expect((await call('/auth/me', { cookie: first })).status).toBe(401);
    expect((await call('/auth/me', { cookie: second })).status).toBe(200);
  });

  it('validates the body with translated field errors (400)', async () => {
    const res = await call('/auth/login', { method: 'POST', body: { email: 'bad' }, lang: 'en' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: 'VALIDATION_FAILED',
      message: { ja: '入力内容に誤りがあります。', en: 'Some fields are invalid.' },
      details: {
        fields: [
          {
            path: 'email',
            code: 'FIELD_INVALID_EMAIL',
            message: {
              ja: 'メールアドレスの形式が正しくありません。',
              en: 'Enter a valid email address.',
            },
          },
          {
            path: 'password',
            code: 'FIELD_REQUIRED',
            message: { ja: '必須項目です。', en: 'This field is required.' },
          },
        ],
      },
    });
  });

  it('rejects non-JSON requests (415, CSRF defence)', async () => {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `email=${encodeURIComponent(A.email)}&password=${PASSWORD}`,
    });
    expect(res.status).toBe(415);
    expect(((await res.json()) as { code: string }).code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });
});

describe('GET /auth/me', () => {
  it('returns 401 without a cookie', async () => {
    const res = await call('/auth/me');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      code: 'AUTH_UNAUTHENTICATED',
      message: { ja: 'ログインが必要です。', en: 'Authentication required.' },
      details: null,
    });
  });

  it('returns 401 for an unknown, malformed or expired token', async () => {
    expect((await call('/auth/me', { cookie: 'x'.repeat(43) })).status).toBe(401);
    expect((await call('/auth/me', { cookie: 'not a token' })).status).toBe(401);

    const token = tokenFrom((await login(A.email, PASSWORD)).setCookie);
    await owner
      .updateTable('sessions')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where('token_hash', '=', hashSessionToken(token))
      .execute();
    expect((await call('/auth/me', { cookie: token })).status).toBe(401);
  });

  it('returns user, tenant, profile, role and locale of the session', async () => {
    const token = tokenFrom((await login(B.email, PASSWORD)).setCookie);
    const res = await call('/auth/me', { cookie: token });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      user: {
        id: B.userId,
        email: B.email,
        firstName: 'Taro',
        lastName: 'User b',
        timeZone: 'Asia/Tokyo',
      },
      tenant: { id: B.tenantId, name: 'Auth test b', slug: `auth-${run}-b` },
      profile: {
        id: expect.any(String),
        apiName: 'sysadmin',
        labelJa: '管理者',
        labelEn: 'Admin',
        isAdmin: true,
        editActivities: true,
        exportData: true,
      },
      role: { id: expect.any(String), apiName: 'ceo', labelJa: '社長', labelEn: 'CEO' },
      locale: 'en',
    });
  });

  it('sets app.tenant_id from the session: each user sees only their own tenant', async () => {
    const tokenA = tokenFrom((await login(A.email, PASSWORD)).setCookie);
    const tokenB = tokenFrom((await login(B.email, PASSWORD)).setCookie);
    const [meA, meB] = await Promise.all([
      call('/auth/me', { cookie: tokenA }),
      call('/auth/me', { cookie: tokenB }),
    ]);
    expect((meA.body as unknown as AuthMe).tenant.id).toBe(A.tenantId);
    expect((meB.body as unknown as AuthMe).tenant.id).toBe(B.tenantId);
  });
});

describe('POST /auth/logout', () => {
  it('deletes the session, clears the cookie, and the old cookie no longer works', async () => {
    const token = tokenFrom((await login(A.email, PASSWORD)).setCookie);
    expect((await call('/auth/me', { cookie: token })).status).toBe(200);

    const res = await call('/auth/logout', { method: 'POST', cookie: token });
    expect(res.status).toBe(204);
    expect(res.setCookie[0]).toMatch(
      new RegExp(`^${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`),
    );
    expect(await sessionFor(token)).toBeUndefined();

    expect((await call('/auth/me', { cookie: token })).status).toBe(401);
  });

  it('requires a session (401)', async () => {
    expect((await call('/auth/logout', { method: 'POST' })).status).toBe(401);
  });
});

describe('public routes', () => {
  it('GET /health needs no session', async () => {
    const res = await call('/health');
    expect(res.status).not.toBe(401);
  });
});
