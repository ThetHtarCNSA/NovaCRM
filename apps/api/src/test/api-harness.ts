import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Kysely } from 'kysely';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { hashPassword } from '../common/password';
import type { Database } from '../database/database';
import { withTenant } from '../database/tenant-context';
import { provisionTenant } from '../modules/tenants/provision-tenant';

/**
 * Helpers for API DB tests (*.db.test.ts): a real Nest app on a random port,
 * fetch-based calls with the session cookie, and provisioned test tenants.
 */

export const TEST_PASSWORD = 'correct-horse-battery';
const COOKIE = 'novacrm_sid'; // NODE_ENV=test -> development cookie name

export interface ApiHarness {
  app: INestApplication;
  baseUrl: string;
}

export async function startApi(): Promise<ApiHarness> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  return { app, baseUrl: `http://127.0.0.1:${port}` };
}

export interface CallOptions {
  method?: string;
  body?: unknown;
  /** Session token (value of the session cookie). */
  token?: string;
  lang?: string;
}

export interface CallResult<T = Record<string, unknown>> {
  status: number;
  body: T;
  setCookie: string[];
}

export async function call<T = Record<string, unknown>>(
  api: ApiHarness,
  path: string,
  opts: CallOptions = {},
): Promise<CallResult<T>> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.cookie = `${COOKIE}=${opts.token}`;
  if (opts.lang) headers['accept-language'] = opts.lang;
  const method = opts.method ?? 'GET';
  if (method !== 'GET') headers['content-type'] = 'application/json';
  const res = await fetch(`${api.baseUrl}${path}`, {
    method,
    headers,
    body: method === 'GET' ? undefined : JSON.stringify(opts.body ?? {}),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: (text ? JSON.parse(text) : undefined) as T,
    setCookie: res.headers.getSetCookie(),
  };
}

/** `details.fields` of an API error body (empty when there are none). */
export function fieldErrors(body: unknown): { path: string; code: string }[] {
  const details = (body as { details?: { fields?: unknown } } | null)?.details;
  return Array.isArray(details?.fields) ? (details.fields as { path: string; code: string }[]) : [];
}

/** Logs in and returns the session token (throws unless the login succeeds). */
export async function loginToken(
  api: ApiHarness,
  email: string,
  password = TEST_PASSWORD,
): Promise<string> {
  const res = await call(api, '/auth/login', { method: 'POST', body: { email, password } });
  if (res.status !== 200) throw new Error(`login ${email} failed: ${res.status}`);
  const header = res.setCookie.find((c) => c.startsWith(`${COOKIE}=`));
  if (!header) throw new Error('no session cookie');
  return header.slice(COOKIE.length + 1).split(';')[0]!;
}

export interface TenantFixture {
  tenantId: string;
  profileIds: Map<string, string>;
  objectIds: Map<string, string>;
  roleId: string;
  admin: { id: string; email: string };
  standard: { id: string; email: string };
}

/**
 * A provisioned tenant (standard profiles, objects, default permissions)
 * with one role, an admin user and a standard user. Created with the owner
 * connection; delete it by slug prefix in afterAll (cascades).
 */
export async function createTenantFixture(
  owner: Kysely<Database>,
  slug: string,
): Promise<TenantFixture> {
  const tenant = await owner
    .insertInto('tenants')
    .values({ name: `Test ${slug}`, slug })
    .returning('id')
    .executeTakeFirstOrThrow();
  const passwordHash = await hashPassword(TEST_PASSWORD);

  return withTenant(owner, tenant.id, async (trx) => {
    const { profileIds, objectIds } = await provisionTenant(trx, tenant.id);
    const role = await trx
      .insertInto('roles')
      .values({ tenant_id: tenant.id, api_name: 'rep', label_ja: '営業', label_en: 'Rep' })
      .returning('id')
      .executeTakeFirstOrThrow();

    const addUser = async (key: string, profile: string) => {
      const email = `${key}@${slug}.test`;
      const row = await trx
        .insertInto('users')
        .values({
          tenant_id: tenant.id,
          email,
          last_name: key,
          profile_id: profileIds.get(profile)!,
          role_id: role.id,
          password_hash: passwordHash,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return { id: row.id, email };
    };

    return {
      tenantId: tenant.id,
      profileIds,
      objectIds,
      roleId: role.id,
      admin: await addUser('admin', 'system_administrator'),
      standard: await addUser('standard', 'standard_user'),
    };
  });
}
