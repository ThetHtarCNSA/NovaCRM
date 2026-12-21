/**
 * Profiles & object permissions (Setup > Roles & permissions), the reusable
 * PermissionService, provisionTenant() and object_definitions constraints.
 * Real Nest app + PostgreSQL with the RLS app role. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type { ProfileObjectPermissions, ProfileSummary } from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import { withTenant } from '../../database/tenant-context';
import type { TenantDbService } from '../../database/tenant-db.service';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  loginToken,
  startApi,
  type TenantFixture,
} from '../../test/api-harness';
import { provisionTenant, STANDARD_OBJECTS } from '../tenants/provision-tenant';
import { PermissionService } from './permission.service';

const env = getEnv();
const owner: Kysely<Database> = createDatabase(env.DATABASE_URL, 2);
/** RLS-restricted app role, as the API uses it. */
const appDb: Kysely<Database> = createDatabase(env.DATABASE_APP_URL, 2);
const run = randomUUID().slice(0, 8);

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;

const flags = (read: boolean, create: boolean, edit: boolean, del: boolean) => ({
  read,
  create,
  edit,
  delete: del,
});

const matrixPath = (profileId: string) => `/profiles/${profileId}/object-permissions`;

function rowFor(matrix: ProfileObjectPermissions, apiName: string) {
  const row = matrix.permissions.find((p) => p.apiName === apiName);
  if (!row) throw new Error(`no row for ${apiName}`);
  return { read: row.read, create: row.create, edit: row.edit, delete: row.delete };
}

beforeAll(async () => {
  A = await createTenantFixture(owner, `perm-${run}-a`);
  B = await createTenantFixture(owner, `perm-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `perm-${run}-%`).execute();
  await Promise.all([owner.destroy(), appDb.destroy()]);
});

describe('access control', () => {
  const profileId = () => A.profileIds.get('standard_user')!;
  const endpoints = (): [string, string][] => [
    ['GET', '/profiles'],
    ['GET', matrixPath(profileId())],
    ['PUT', matrixPath(profileId())],
  ];

  it('every endpoint needs a session (401)', async () => {
    for (const [method, path] of endpoints()) {
      expect((await call(api, path, { method })).status, `${method} ${path}`).toBe(401);
    }
  });

  it('every endpoint is admin-only (403 for a standard user)', async () => {
    for (const [method, path] of endpoints()) {
      const res = await call(api, path, { method, token: standardA, body: { permissions: [] } });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.code).toBe('AUTH_FORBIDDEN');
    }
  });

  it('a standard user cannot grant themselves delete (nothing changes)', async () => {
    const res = await call(api, matrixPath(profileId()), {
      method: 'PUT',
      token: standardA,
      body: {
        permissions: [{ objectId: A.objectIds.get('Account'), ...flags(true, true, true, true) }],
      },
    });
    expect(res.status).toBe(403);
    const row = await owner
      .selectFrom('object_permissions')
      .select('can_delete')
      .where('profile_id', '=', profileId())
      .where('object_id', '=', A.objectIds.get('Account')!)
      .executeTakeFirstOrThrow();
    expect(row.can_delete).toBe(false);
  });
});

describe('GET /profiles', () => {
  it('lists the tenant’s profiles, admin profile first', async () => {
    const res = await call<ProfileSummary[]>(api, '/profiles', { token: adminA });
    expect(res.status).toBe(200);
    expect(res.body.map((p) => p.apiName)).toEqual([
      'system_administrator',
      'read_only',
      'standard_user',
    ]);
    expect(res.body[0]).toMatchObject({ isAdmin: true, isSystem: true, labelJa: 'システム管理者' });
    expect(res.body.map((p) => p.id)).not.toContain(B.profileIds.get('standard_user'));
  });
});

describe('GET /profiles/:id/object-permissions', () => {
  it('returns the default matrix of each standard profile', async () => {
    const get = async (profile: string) =>
      (
        await call<ProfileObjectPermissions>(api, matrixPath(A.profileIds.get(profile)!), {
          token: adminA,
        })
      ).body;

    const standard = await get('standard_user');
    expect(standard.editable).toBe(true);
    expect(standard.permissions.map((p) => p.apiName)).toEqual(
      STANDARD_OBJECTS.map((o) => o.api_name),
    );
    expect(standard.permissions[0]).toMatchObject({
      labelJa: '取引先',
      pluralEn: 'Accounts',
      isCustom: false,
    });
    for (const o of STANDARD_OBJECTS) {
      expect(rowFor(standard, o.api_name)).toEqual(flags(true, true, true, false));
    }

    const readOnly = await get('read_only');
    for (const o of STANDARD_OBJECTS) {
      expect(rowFor(readOnly, o.api_name)).toEqual(flags(true, false, false, false));
    }

    const admin = await get('system_administrator');
    expect(admin.editable).toBe(false);
    for (const o of STANDARD_OBJECTS) {
      expect(rowFor(admin, o.api_name)).toEqual(flags(true, true, true, true));
    }
  });

  it('a profile of another tenant is not found (404)', async () => {
    const res = await call(api, matrixPath(B.profileIds.get('standard_user')!), { token: adminA });
    expect(res.status).toBe(404);
  });
});

describe('PUT /profiles/:id/object-permissions', () => {
  const put = (profileId: string, permissions: unknown[]) =>
    call<ProfileObjectPermissions>(api, matrixPath(profileId), {
      method: 'PUT',
      token: adminA,
      body: { permissions },
    });

  it('saves rows, normalizes them (grant what is missing) and leaves other objects alone', async () => {
    const profileId = A.profileIds.get('read_only')!;
    const res = await put(profileId, [
      // Delete only → Edit and Read are added.
      { objectId: A.objectIds.get('Lead'), ...flags(false, false, false, true) },
      // Create only → Read is added.
      { objectId: A.objectIds.get('Contact'), ...flags(false, true, false, false) },
      // Nothing.
      { objectId: A.objectIds.get('Opportunity'), ...flags(false, false, false, false) },
    ]);
    expect(res.status).toBe(200);
    expect(rowFor(res.body, 'Lead')).toEqual(flags(true, false, true, true));
    expect(rowFor(res.body, 'Contact')).toEqual(flags(true, true, false, false));
    expect(rowFor(res.body, 'Opportunity')).toEqual(flags(false, false, false, false));
    // Not sent → unchanged default.
    expect(rowFor(res.body, 'Account')).toEqual(flags(true, false, false, false));

    // Persisted (and readable again with GET).
    const again = await call<ProfileObjectPermissions>(api, matrixPath(profileId), {
      token: adminA,
    });
    expect(rowFor(again.body, 'Lead')).toEqual(flags(true, false, true, true));
  });

  it('admin profiles cannot be changed (409 PROFILE_NOT_EDITABLE)', async () => {
    const res = await put(A.profileIds.get('system_administrator')!, [
      { objectId: A.objectIds.get('Account'), ...flags(false, false, false, false) },
    ]);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'PROFILE_NOT_EDITABLE' });
  });

  it('rejects unknown objects, objects of another tenant and duplicates (400)', async () => {
    const profileId = A.profileIds.get('standard_user')!;
    const res = await put(profileId, [
      { objectId: B.objectIds.get('Account'), ...flags(true, true, true, true) },
      { objectId: randomUUID(), ...flags(true, false, false, false) },
      { objectId: A.objectIds.get('Lead'), ...flags(true, false, false, false) },
      { objectId: A.objectIds.get('Lead'), ...flags(true, false, false, false) },
    ]);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((res.body as unknown as { errors: unknown[] }).errors).toEqual([
      expect.objectContaining({ path: 'permissions.3.objectId', code: 'FIELD_DUPLICATE' }),
      expect.objectContaining({ path: 'permissions.0.objectId', code: 'FIELD_INVALID_REFERENCE' }),
      expect.objectContaining({ path: 'permissions.1.objectId', code: 'FIELD_INVALID_REFERENCE' }),
    ]);
    // Tenant B's permission rows are untouched.
    const rowsB = await owner
      .selectFrom('object_permissions')
      .select('can_delete')
      .where('tenant_id', '=', B.tenantId)
      .where('can_delete', '=', true)
      .execute();
    expect(rowsB).toHaveLength(STANDARD_OBJECTS.length); // admin profile only
  });

  it('a profile of another tenant is not found (404)', async () => {
    const res = await put(B.profileIds.get('standard_user')!, []);
    expect(res.status).toBe(404);
  });
});

describe('PermissionService', () => {
  // Called with an explicit context, as jobs (no HTTP request) will do.
  const service = new PermissionService(undefined as unknown as TenantDbService);

  const check = (
    tenantId: string,
    auth: { profileId: string; isAdmin: boolean },
    apiName: string,
  ) => withTenant(appDb, tenantId, (trx) => service.objectAccess({ apiName }, { trx, auth }));

  it('follows the saved permissions, immediately after an update', async () => {
    const profileId = A.profileIds.get('standard_user')!;
    const auth = { profileId, isAdmin: false };
    expect(await check(A.tenantId, auth, 'Opportunity')).toEqual(flags(true, true, true, false));

    const res = await call(api, matrixPath(profileId), {
      method: 'PUT',
      token: adminA,
      body: {
        permissions: [
          { objectId: A.objectIds.get('Opportunity'), ...flags(true, false, true, true) },
        ],
      },
    });
    expect(res.status).toBe(200);
    expect(await check(A.tenantId, auth, 'Opportunity')).toEqual(flags(true, false, true, true));

    await withTenant(appDb, A.tenantId, async (trx) => {
      const ctx = { trx, auth };
      const opp = { id: A.objectIds.get('Opportunity')! };
      expect(await service.can('delete', opp, ctx)).toBe(true);
      expect(await service.can('create', opp, ctx)).toBe(false);
      await expect(service.assert('create', opp, ctx)).rejects.toMatchObject({
        status: 403,
        code: 'PERMISSION_DENIED',
      });
      await expect(service.assert('edit', opp, ctx)).resolves.toBeUndefined();
    });
  });

  it('no row or unknown object → no access', async () => {
    const auth = { profileId: A.profileIds.get('standard_user')!, isAdmin: false };
    expect(await check(A.tenantId, auth, 'Nothing__c')).toEqual(flags(false, false, false, false));
  });

  it('admin profiles always have full access', async () => {
    const auth = { profileId: A.profileIds.get('system_administrator')!, isAdmin: true };
    expect(await check(A.tenantId, auth, 'Account')).toEqual(flags(true, true, true, true));
  });

  it('never reads another tenant’s permissions (RLS)', async () => {
    // Tenant B's standard profile has read on Account, but queried inside
    // tenant A's context its rows are invisible.
    const auth = { profileId: B.profileIds.get('standard_user')!, isAdmin: false };
    expect(await check(A.tenantId, auth, 'Account')).toEqual(flags(false, false, false, false));
    expect(await check(B.tenantId, auth, 'Account')).toEqual(flags(true, true, true, false));
  });
});

describe('provisionTenant', () => {
  it('works as the RLS app role and is idempotent (keeps changed permissions)', async () => {
    const slug = `perm-${run}-prov`;
    const tenant = await owner
      .insertInto('tenants')
      .values({ name: 'Provision test', slug })
      .returning('id')
      .executeTakeFirstOrThrow();

    const first = await withTenant(appDb, tenant.id, (trx) => provisionTenant(trx, tenant.id));
    expect([...first.profileIds.keys()]).toEqual([
      'system_administrator',
      'standard_user',
      'read_only',
    ]);
    expect([...first.objectIds.keys()]).toEqual(['Account', 'Contact', 'Lead', 'Opportunity']);

    // An admin removes Read Only's access to Lead; a second run must keep that.
    await owner
      .updateTable('object_permissions')
      .set({ can_read: false })
      .where('profile_id', '=', first.profileIds.get('read_only')!)
      .where('object_id', '=', first.objectIds.get('Lead')!)
      .execute();

    const second = await withTenant(appDb, tenant.id, (trx) => provisionTenant(trx, tenant.id));
    expect(second.objectIds).toEqual(first.objectIds);
    expect(second.profileIds).toEqual(first.profileIds);

    const rows = await owner
      .selectFrom('object_permissions')
      .select(['profile_id', 'object_id', 'can_read'])
      .where('tenant_id', '=', tenant.id)
      .execute();
    expect(rows).toHaveLength(3 * 4);
    const lead = rows.find(
      (r) =>
        r.profile_id === first.profileIds.get('read_only') &&
        r.object_id === first.objectIds.get('Lead'),
    );
    expect(lead?.can_read).toBe(false);
  });
});

describe('object_definitions', () => {
  it('api_name is unique per tenant (UNIQUE (tenant_id, api_name))', async () => {
    await expect(
      owner
        .insertInto('object_definitions')
        .values({
          tenant_id: A.tenantId,
          api_name: 'Account',
          label_ja: '重複',
          label_en: 'Duplicate',
          plural_ja: '重複',
          plural_en: 'Duplicates',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });
    // The same api_name in another tenant is fine (both fixtures have Account).
    expect(A.objectIds.get('Account')).not.toBe(B.objectIds.get('Account'));
  });

  it('deleting an object deletes its permission rows (cascade)', async () => {
    const object = await owner
      .insertInto('object_definitions')
      .values({
        tenant_id: A.tenantId,
        api_name: 'Temp__c',
        label_ja: '一時',
        label_en: 'Temp',
        plural_ja: '一時',
        plural_en: 'Temps',
        is_custom: true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await owner
      .insertInto('object_permissions')
      .values({
        tenant_id: A.tenantId,
        profile_id: A.profileIds.get('standard_user')!,
        object_id: object.id,
        can_read: true,
      })
      .execute();
    await owner.deleteFrom('object_definitions').where('id', '=', object.id).execute();
    const rows = await owner
      .selectFrom('object_permissions')
      .select('id')
      .where('object_id', '=', object.id)
      .execute();
    expect(rows).toEqual([]);
  });

  it('permission rows must reference an object of the same tenant', async () => {
    await expect(
      owner
        .insertInto('object_permissions')
        .values({
          tenant_id: A.tenantId,
          profile_id: A.profileIds.get('read_only')!,
          object_id: B.objectIds.get('Account')!,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });
  });
});
