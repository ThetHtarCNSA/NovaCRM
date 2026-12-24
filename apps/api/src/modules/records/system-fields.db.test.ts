/**
 * System fields (Milestone 6-B): OwnerId, CreatedById, CreatedDate,
 * LastModifiedById, LastModifiedDate on every object; changing the owner
 * (permissions, FLS, history), owners of master-detail details, formulas with
 * Owner.Name, deactivated owners, the user lookup, the migration's backfill
 * and tenant isolation.
 * Real Nest app + PostgreSQL. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type {
  FieldDetail,
  FormulaPickerObject,
  ObjectDetail,
  RecordDetail,
  RecordHistoryResponse,
  RecordListResponse,
  RecordObjectDescribe,
  UserLookupItem,
} from '@novacrm/shared';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import {
  addSystemFields,
  backfillOwners,
  syncDetailOwners,
} from '../../database/migrations/0014_system_fields';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  fieldErrors,
  loginToken,
  startApi,
  type TenantFixture,
} from '../../test/api-harness';

const owner: Kysely<Database> = createDatabase(getEnv().DATABASE_URL, 2);
const run = randomUUID().slice(0, 8);
const SYSTEM = ['OwnerId', 'CreatedById', 'CreatedDate', 'LastModifiedById', 'LastModifiedDate'];

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let admin: string;
let standard: string;
let readOnly: string;
let adminB: string;
/** Users of tenant A who only own records. */
let yamada: string;
let sato: string;

let counter = 0;
const path = (o: string, id?: string, rest = '') => `/records/${o}${id ? `/${id}` : ''}${rest}`;

async function ok<T>(url: string, method: string, body: unknown, token = admin): Promise<T> {
  const res = await call<T>(api, url, { method, token, body });
  if (res.status >= 300) throw new Error(`${method} ${url}: ${JSON.stringify(res.body)}`);
  return res.body;
}
const createObject = () =>
  ok<ObjectDetail>('/metadata/objects', 'POST', {
    apiName: `Sys_${run}_${++counter}`,
    labelJa: 'システム',
    labelEn: 'System',
    pluralJa: 'システム',
    pluralEn: 'Systems',
    deploymentStatus: 'deployed',
    trackFieldHistory: true,
  });
const addField = (o: string, body: Record<string, unknown>) =>
  ok<FieldDetail>(`/metadata/objects/${o}/fields`, 'POST', {
    labelJa: '項目',
    labelEn: 'Field',
    ...body,
  });
const create = (o: string, data: Record<string, unknown>, extra = {}, token = admin) =>
  ok<RecordDetail>(path(o), 'POST', { data, ...extra }, token);
const get = async (o: string, id: string, query = '') =>
  ok<RecordDetail>(path(o, id, query), 'GET', undefined);
const setOwner = (o: string, id: string, ownerId: unknown, token = admin) =>
  call<RecordDetail & { code?: string }>(api, path(o, id), {
    method: 'PATCH',
    token,
    body: { ownerId },
  });
const ownerOf = async (id: string) =>
  (
    await owner
      .selectFrom('records')
      .select('owner_id')
      .where('id', '=', id)
      .executeTakeFirstOrThrow()
  ).owner_id;

async function addUser(
  t: TenantFixture,
  key: string,
  values: { last_name: string; first_name?: string; profile?: string; role?: boolean },
) {
  const { password_hash } = await owner
    .selectFrom('users')
    .select('password_hash')
    .where('id', '=', t.admin.id)
    .executeTakeFirstOrThrow();
  const row = await owner
    .insertInto('users')
    .values({
      tenant_id: t.tenantId,
      email: `${key}@sys-${run}.test`,
      last_name: values.last_name,
      first_name: values.first_name ?? null,
      profile_id: t.profileIds.get(values.profile ?? 'standard_user')!,
      role_id: values.role ? t.roleId : null,
      password_hash,
    })
    .returning(['id', 'email'])
    .executeTakeFirstOrThrow();
  return row;
}

async function setFls(o: string, field: string, flags: { visible: boolean; read_only: boolean }) {
  const f = await ok<FieldDetail>(`/metadata/objects/${o}/fields/${field}`, 'GET', undefined);
  await owner
    .updateTable('field_permissions')
    .set(flags)
    .where('field_id', '=', f.id)
    .where('profile_id', '=', A.profileIds.get('standard_user')!)
    .execute();
}

const masterDetail = (apiName: string, master: ObjectDetail, settings = {}) => ({
  apiName,
  type: 'master_detail',
  settings: { related_object_id: master.id, ...settings },
});

// Parent ← Child (master-detail, reparenting) ← Grandchild (master-detail).
let Parent: ObjectDetail;
let Child: ObjectDetail;
let Grandchild: ObjectDetail;

beforeAll(async () => {
  A = await createTenantFixture(owner, `sys-${run}-a`);
  B = await createTenantFixture(owner, `sys-${run}-b`);
  yamada = (await addUser(A, 'yamada', { last_name: '山田', first_name: '太郎' })).id;
  sato = (await addUser(A, 'sato', { last_name: '佐藤', first_name: '花子' })).id;
  const reader = await addUser(A, 'reader', { last_name: '参照', profile: 'read_only' });
  api = await startApi();
  admin = await loginToken(api, A.admin.email);
  standard = await loginToken(api, A.standard.email);
  readOnly = await loginToken(api, reader.email);
  adminB = await loginToken(api, B.admin.email);

  Parent = await createObject();
  Child = await createObject();
  Grandchild = await createObject();
  await addField(Child.apiName, masterDetail('Parent', Parent, { allow_reparenting: true }));
  await addField(Grandchild.apiName, masterDetail('Child', Child));
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `sys-${run}-%`).execute();
  await owner.destroy();
});

describe('metadata', () => {
  it('every object, standard and custom, has the system fields as standard fields', async () => {
    for (const name of ['Account', 'Contact', 'Lead', 'Opportunity', Parent.apiName]) {
      const o = await ok<ObjectDetail>(`/metadata/objects/${name}`, 'GET', undefined);
      const system = o.fields.filter((f) => f.systemColumn);
      expect(system.map((f) => f.apiName)).toEqual(SYSTEM);
      expect(system.every((f) => !f.isCustom && !f.isNameField)).toBe(true);
      expect(system.filter((f) => f.inLayout).map((f) => f.apiName)).toEqual(['OwnerId']);
      // No old text owner next to it.
      expect(o.fields.filter((f) => f.labelJa === '所有者')).toHaveLength(1);
    }
  });

  it('cannot be deleted, not even in the database; the whole object still can', async () => {
    const o = await createObject();
    const res = await call(api, `/metadata/objects/${o.apiName}/fields/OwnerId`, {
      method: 'DELETE',
      token: admin,
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('FIELD_STANDARD_PROTECTED');
    await expect(
      owner
        .deleteFrom('field_definitions')
        .where('object_id', '=', o.id)
        .where('system_column', '=', 'owner_id')
        .execute(),
    ).rejects.toThrow(/SYSTEM_FIELD_PROTECTED/);
    await ok(`/metadata/objects/${o.apiName}`, 'DELETE', undefined);
  });

  it('labels, layout and owner history can change; audit fields cannot be tracked or editable', async () => {
    const o = await createObject();
    const field = (name: string) => `/metadata/objects/${o.apiName}/fields/${name}`;
    const owned = await ok<FieldDetail>(field('OwnerId'), 'PATCH', {
      labelJa: '担当',
      trackHistory: true,
      inLayout: false,
    });
    expect(owned).toMatchObject({ labelJa: '担当', trackHistory: true, inLayout: false });

    const tracked = await call(api, field('CreatedDate'), {
      method: 'PATCH',
      token: admin,
      body: { trackHistory: true },
    });
    expect(tracked.body.code).toBe('FIELD_HISTORY_NOT_SUPPORTED');
    const fls = await ok<FieldDetail>(field('CreatedById'), 'PATCH', {
      fieldPermissions: [
        { profileId: A.profileIds.get('standard_user'), visible: true, readOnly: false },
      ],
    });
    expect(fls.fieldPermissions.find((p) => p.profileApiName === 'standard_user')).toMatchObject({
      visible: true,
      readOnly: true,
    });
  });
});

describe('records', () => {
  it('a new record belongs to the current user; values come from the columns only', async () => {
    const r = await create('Account', { Name: '新規' }, {}, standard);
    expect(r.owner).toEqual({ id: A.standard.id, name: 'standard', isActive: true });
    expect(r.fields.OwnerId).toEqual({ value: A.standard.id, display: 'standard' });
    expect(r.fields.CreatedById?.value).toBe(A.standard.id);
    expect(r.fields.CreatedDate?.value).toBe(r.createdAt);
    expect(r.fields.LastModifiedDate?.display).toBeTruthy();
    const { data } = await owner
      .selectFrom('records')
      .select('data')
      .where('id', '=', r.id)
      .executeTakeFirstOrThrow();
    for (const name of SYSTEM) expect(data).not.toHaveProperty(name);
  });

  it('audit fields cannot be written', async () => {
    const res = await call(api, path('Account'), {
      method: 'POST',
      token: admin,
      body: { data: { Name: 'x', CreatedById: yamada, LastModifiedDate: '2020-01-01T00:00:00Z' } },
    });
    expect(res.status).toBe(400);
    expect(fieldErrors(res.body).map((e) => [e.path, e.code])).toEqual([
      ['data.CreatedById', 'FIELD_READ_ONLY'],
      ['data.LastModifiedDate', 'FIELD_READ_ONLY'],
    ]);
  });

  it('lists sort and filter by system fields, with stable paging', async () => {
    const o = await createObject();
    const ids: string[] = [];
    for (const [name, ownerId] of [
      ['1', sato],
      ['2', yamada],
      ['3', sato],
    ]) {
      ids.push((await create(o.apiName, { Name: name }, { ownerId })).id);
    }
    const list = (query: string) =>
      ok<RecordListResponse>(path(o.apiName, undefined, `?${query}`), 'GET', undefined);
    const mine = await list(`f.OwnerId.eq=${sato}`);
    expect(mine.records.map((r) => r.name).sort()).toEqual(['1', '3']);
    expect((await list('f.CreatedDate.gte=2999-01-01T00:00:00Z')).totalCount).toBe(0);

    for (const sort of ['OwnerId', 'CreatedDate', 'LastModifiedById']) {
      const seen: string[] = [];
      let cursor: string | null = '';
      while (cursor !== null) {
        const page: RecordListResponse = await list(
          `sort=${sort}&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        seen.push(...page.records.map((r) => r.id));
        cursor = page.nextCursor;
      }
      expect(seen.toSorted(), sort).toEqual(ids.toSorted());
      if (sort === 'CreatedDate') expect(seen).toEqual(ids);
    }
  });
});

describe('change owner', () => {
  it('needs the edit permission: admin and Standard User may, Read Only may not', async () => {
    const r = await create('Account', { Name: '所有者変更' });
    const byStandard = await setOwner('Account', r.id, yamada, standard);
    expect(byStandard.status).toBe(200);
    expect(byStandard.body.owner).toEqual({ id: yamada, name: '山田 太郎', isActive: true });
    expect(byStandard.body.updatedBy?.id).toBe(A.standard.id);
    expect((await setOwner('Account', r.id, sato)).status).toBe(200);

    const denied = await setOwner('Account', r.id, yamada, readOnly);
    expect(denied.status).toBe(403);
    expect(await ownerOf(r.id)).toBe(sato);
  });

  it('field-level security applies to ownerId and data.OwnerId; hidden fields are not returned', async () => {
    const o = await createObject();
    const r = await create(o.apiName, { Name: 'FLS' });
    await setFls(o.apiName, 'OwnerId', { visible: true, read_only: true });
    const viaOwnerId = await setOwner(o.apiName, r.id, yamada, standard);
    expect(viaOwnerId.status).toBe(400);
    expect(fieldErrors(viaOwnerId.body)[0]).toMatchObject({ code: 'FIELD_READ_ONLY' });
    const viaData = await call(api, path(o.apiName, r.id), {
      method: 'PATCH',
      token: standard,
      body: { data: { OwnerId: yamada } },
    });
    expect(viaData.status).toBe(400);

    await setFls(o.apiName, 'OwnerId', { visible: false, read_only: false });
    await setFls(o.apiName, 'CreatedDate', { visible: false, read_only: false });
    const seen = await call<RecordDetail>(api, path(o.apiName, r.id), { token: standard });
    expect(seen.body).toMatchObject({ owner: null, createdAt: null });
    expect(seen.body.fields).not.toHaveProperty('OwnerId');
    expect(seen.body.createdBy?.id).toBe(A.admin.id);
  });

  it('refuses unknown, inactive and other tenants’ users, and a blank owner', async () => {
    const r = await create('Account', { Name: '不正' });
    const gone = await addUser(A, `gone${++counter}`, { last_name: '退職' });
    await owner
      .updateTable('users')
      .set({ status: 'inactive' })
      .where('id', '=', gone.id)
      .execute();
    for (const id of [randomUUID(), gone.id, B.admin.id]) {
      const res = await setOwner('Account', r.id, id);
      expect(res.status).toBe(400);
      expect(fieldErrors(res.body)).toEqual([
        expect.objectContaining({ path: 'ownerId', code: 'FIELD_INVALID_REFERENCE' }),
      ]);
    }
    const blank = await call(api, path('Account', r.id), {
      method: 'PATCH',
      token: admin,
      body: { data: { OwnerId: null } },
    });
    expect(fieldErrors(blank.body)[0]).toMatchObject({ code: 'FIELD_REQUIRED' });
    expect(await ownerOf(r.id)).toBe(A.admin.id);
  });

  it('writes field history with both names when OwnerId is tracked', async () => {
    const o = await createObject();
    await ok(`/metadata/objects/${o.apiName}/fields/OwnerId`, 'PATCH', { trackHistory: true });
    const r = await create(o.apiName, { Name: '履歴' }, { ownerId: yamada });
    await setOwner(o.apiName, r.id, sato);
    await setOwner(o.apiName, r.id, sato); // no change, no row
    const h = async (locale: string) =>
      (
        await ok<RecordHistoryResponse>(
          path(o.apiName, r.id, `/history?locale=${locale}`),
          'GET',
          undefined,
        )
      ).entries.filter((e) => e.event === 'updated');
    expect(await h('ja')).toEqual([
      expect.objectContaining({
        field: expect.objectContaining({ apiName: 'OwnerId' }),
        oldValue: { value: yamada, display: '山田 太郎' },
        newValue: { value: sato, display: '佐藤 花子' },
      }),
    ]);
    expect((await h('en'))[0]?.newValue?.display).toBe('花子 佐藤');
  });

  it('a deactivated owner is still shown, marked as inactive', async () => {
    const user = await addUser(A, `leaver${++counter}`, { last_name: '鈴木', first_name: '一郎' });
    const r = await create('Account', { Name: '引継ぎ' }, { ownerId: user.id });
    await ok(`/users/${user.id}/deactivate`, 'POST', {});
    const ja = await get('Account', r.id, '?locale=ja');
    expect(ja.owner).toEqual({ id: user.id, name: '鈴木 一郎', isActive: false });
    expect(ja.fields.OwnerId?.display).toBe('鈴木 一郎 (無効)');
    expect((await get('Account', r.id, '?locale=en')).fields.OwnerId?.display).toBe(
      '一郎 鈴木 (Inactive)',
    );
    // Other fields can still be edited, also when the same owner is sent along.
    await ok(path('Account', r.id), 'PATCH', { data: { Phone: '03-0000-0000' }, ownerId: user.id });
  });
});

describe('master-detail: details have the owner of their master', () => {
  async function tree(ownerId: string) {
    const parent = await create(Parent.apiName, { Name: '親' }, { ownerId });
    const child = await create(Child.apiName, { Name: '子', Parent__c: parent.id }, {}, standard);
    const grand = await create(Grandchild.apiName, { Name: '孫', Child__c: child.id });
    return { parent, child, grand };
  }

  it('on create, whoever creates them', async () => {
    const { child, grand } = await tree(yamada);
    expect(child.owner?.id).toBe(yamada);
    expect(child.createdBy?.id).toBe(A.standard.id);
    expect(grand.owner?.id).toBe(yamada);
  });

  it('changing the master owner changes 2 levels of details, with history, not other records', async () => {
    await ok(`/metadata/objects/${Grandchild.apiName}/fields/OwnerId`, 'PATCH', {
      trackHistory: true,
    });
    const mine = await tree(yamada);
    const other = await tree(yamada);
    expect((await setOwner(Parent.apiName, mine.parent.id, sato)).status).toBe(200);
    for (const r of [mine.parent, mine.child, mine.grand]) expect(await ownerOf(r.id)).toBe(sato);
    for (const r of [other.parent, other.child, other.grand])
      expect(await ownerOf(r.id)).toBe(yamada);

    const after = await get(Grandchild.apiName, mine.grand.id);
    expect(after.updatedAt).toBe(mine.grand.updatedAt);
    const history = await ok<RecordHistoryResponse>(
      path(Grandchild.apiName, mine.grand.id, '/history?locale=ja'),
      'GET',
      undefined,
    );
    expect(history.entries[0]).toMatchObject({
      oldValue: { display: '山田 太郎' },
      newValue: { display: '佐藤 花子' },
    });
  });

  it('reparenting takes the new master’s owner, details included', async () => {
    const from = await tree(yamada);
    const to = await create(Parent.apiName, { Name: '別の親' }, { ownerId: sato });
    const moved = await ok<RecordDetail>(path(Child.apiName, from.child.id), 'PATCH', {
      data: { Parent__c: to.id },
    });
    expect(moved.owner?.id).toBe(sato);
    expect(await ownerOf(from.grand.id)).toBe(sato);
  });

  it('OwnerId is read-only on details: 409 from the API, for admins too', async () => {
    const { child } = await tree(yamada);
    const res = await setOwner(Child.apiName, child.id, sato);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RECORD_OWNER_FOLLOWS_MASTER');
    const viaData = await call(api, path(Child.apiName, child.id), {
      method: 'PATCH',
      token: admin,
      body: { data: { OwnerId: sato } },
    });
    expect(viaData.status).toBe(409);
    const onCreate = await call(api, path(Child.apiName), {
      method: 'POST',
      token: admin,
      body: { data: { Name: 'x', Parent__c: child.fields.Parent__c?.value }, ownerId: sato },
    });
    expect(onCreate.status).toBe(409);
    expect(await ownerOf(child.id)).toBe(yamada);
    // The owner it already has is not a change.
    expect((await setOwner(Child.apiName, child.id, yamada)).status).toBe(200);

    const d = await ok<RecordObjectDescribe>(path(Child.apiName, 'describe'), 'GET', undefined);
    expect(d.ownerFollowsMaster).toBe(true);
    expect(d.fields.find((f) => f.apiName === 'OwnerId')?.readOnly).toBe(true);
    const p = await ok<RecordObjectDescribe>(path(Parent.apiName, 'describe'), 'GET', undefined);
    expect(p.ownerFollowsMaster).toBe(false);
    expect(p.fields.find((f) => f.apiName === 'OwnerId')?.readOnly).toBe(false);
  });

  it('two masters: the first decides; after its deletion the other one does', async () => {
    const [m1, m2, d] = [await createObject(), await createObject(), await createObject()];
    await addField(d.apiName, masterDetail('First', m1));
    await addField(d.apiName, masterDetail('Second', m2));
    const r1 = await create(m1.apiName, { Name: '1' }, { ownerId: yamada });
    const r2 = await create(m2.apiName, { Name: '2' }, { ownerId: sato });
    const detail = await create(d.apiName, { Name: 'd', First__c: r1.id, Second__c: r2.id });
    expect(detail.owner?.id).toBe(yamada);
    await setOwner(m2.apiName, r2.id, A.standard.id);
    expect(await ownerOf(detail.id)).toBe(yamada);
    await ok(`/metadata/objects/${d.apiName}/fields/First__c`, 'DELETE', undefined);
    expect(await ownerOf(detail.id)).toBe(A.standard.id);
  });

  it('details created while the master owner changes never keep the old owner', async () => {
    for (let i = 0; i < 5; i += 1) {
      const parent = await create(Parent.apiName, { Name: `競合${i}` }, { ownerId: yamada });
      const child = await create(Child.apiName, { Name: '子', Parent__c: parent.id });
      const [change, ...made] = await Promise.all([
        setOwner(Parent.apiName, parent.id, sato),
        ...Array.from({ length: 4 }, () =>
          create(Grandchild.apiName, { Name: '孫', Child__c: child.id }),
        ),
      ]);
      expect(change.status).toBe(200);
      for (const g of made) expect(await ownerOf(g.id)).toBe(sato);
    }
  });
});

describe('formulas', () => {
  const formula = (apiName: string, text: string, returnType = 'text') => ({
    apiName,
    type: 'formula',
    settings: { formula: text, return_type: returnType },
  });

  it('Owner.Name, Owner.Email, CreatedBy.Name, dates, and owners of parent records', async () => {
    const o = await createObject();
    await addField(o.apiName, {
      apiName: 'Client',
      type: 'lookup',
      settings: { related_object_id: A.objectIds.get('Account') },
    });
    await addField(o.apiName, formula('OwnerName', 'Owner.Name'));
    await addField(o.apiName, formula('OwnerMail', 'owner.email'));
    await addField(o.apiName, formula('Creator', 'CreatedBy.Name & "/" & LastModifiedBy.Name'));
    await addField(o.apiName, formula('ClientOwner', 'Client__r.Owner.Name'));
    await addField(o.apiName, formula('Made', 'CreatedDate', 'datetime'));

    const client = await create('Account', { Name: '顧客' }, { ownerId: sato });
    const r = await create(
      o.apiName,
      { Name: '数式', Client__c: client.id },
      { ownerId: yamada },
      standard,
    );
    const f = (await get(o.apiName, r.id, '?locale=ja')).fields;
    expect(f.OwnerName__c?.value).toBe('山田 太郎');
    expect(f.OwnerMail__c?.value).toBe(`yamada@sys-${run}.test`);
    expect(f.Creator__c?.value).toBe('standard/standard');
    expect(f.ClientOwner__c?.value).toBe('佐藤 花子');
    expect(new Date(String(f.Made__c?.value)).getTime()).toBe(new Date(r.createdAt!).getTime());

    // Follows the owner at once: nothing is stored.
    const changed = await setOwner(o.apiName, r.id, sato);
    expect(changed.body.fields.OwnerName__c?.value).toBe('佐藤 花子');
  });

  it('reads only Name and Email of users', async () => {
    const check = (text: string) =>
      ok<{ ok: boolean; error?: { code: string } }>('/metadata/formula/check', 'POST', {
        objectApiName: 'Account',
        formula: text,
        returnType: 'text',
      });
    expect((await check('Owner.Name')).ok).toBe(true);
    for (const text of ['Owner.password_hash', 'Owner.Status', 'Owner.failed_login_count'])
      expect((await check(text)).error?.code).toBe('FORMULA_UNKNOWN_FIELD');
    expect((await check('OwnerId.Name')).error?.code).toBe('FORMULA_RELATIONSHIP_NAME_REQUIRED');

    const picker = (name: string) =>
      ok<FormulaPickerObject>(`/metadata/formula/fields/${name}`, 'GET', undefined);
    const ownerField = (await picker('Account')).fields.find((f) => f.apiName === 'OwnerId');
    expect(ownerField).toMatchObject({
      relationshipName: 'Owner',
      relatedObject: { apiName: 'User' },
    });
    expect((await picker('User')).fields.map((f) => f.apiName)).toEqual(['Name', 'Email']);
  });
});

describe('GET /users/lookup', () => {
  const lookup = (q = '', token = admin, locale = 'ja') =>
    call<UserLookupItem[]>(api, `/users/lookup?q=${encodeURIComponent(q)}&locale=${locale}`, {
      token,
    });

  it('returns id, name and secondary only, to every signed-in user', async () => {
    const res = await lookup('', standard);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(3);
    for (const user of res.body)
      expect(Object.keys(user).sort()).toEqual(['id', 'name', 'secondary']);
    // No full email, password hash or login state anywhere in the body.
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/@|argon2|password|session|status|locked|failed/i);
    expect((await call(api, '/users/lookup')).status).toBe(401);
    // The full user list stays admin-only.
    expect((await call(api, '/users', { token: standard })).status).toBe(403);
  });

  it('active users only; secondary is the role, or the email local part', async () => {
    const key = `kim${++counter}`;
    const a = await addUser(A, `${key}a`, { last_name: '金', first_name: '一', role: true });
    const b = await addUser(A, `${key}b`, { last_name: '金', first_name: '二' });
    const off = await addUser(A, `${key}c`, { last_name: '金', first_name: '三' });
    await owner.updateTable('users').set({ status: 'inactive' }).where('id', '=', off.id).execute();
    const found = (await lookup('金')).body;
    expect(found).toHaveLength(2);
    expect(found).toEqual(
      expect.arrayContaining([
        { id: a.id, name: '金 一', secondary: '営業' },
        { id: b.id, name: '金 二', secondary: `${key}b` },
      ]),
    );
    // Same name and same role: the role would not tell them apart.
    await addUser(A, `${key}d`, { last_name: '金', first_name: '一', role: true });
    const twins = (await lookup('金一')).body;
    expect(twins.map((u) => u.secondary).sort()).toEqual([`${key}a`, `${key}d`]);
  });

  it('matches names with or without a space; % is literal; no email domain search', async () => {
    for (const q of ['山田太郎', '山田 太郎', '山田　太郎', '太郎'])
      expect(
        (await lookup(q)).body.map((u) => u.id),
        q,
      ).toEqual([yamada]);
    expect((await lookup('%')).body).toEqual([]);
    expect((await lookup(`sys-${run}`)).body).toEqual([]);
  });
});

describe('tenant isolation', () => {
  it('another tenant sees neither the records, the users, nor can it change owners', async () => {
    const r = await create('Account', { Name: '秘密' }, { ownerId: yamada });
    expect((await setOwner('Account', r.id, B.admin.id, adminB)).status).toBe(404);
    const users = await call<UserLookupItem[]>(api, '/users/lookup', { token: adminB });
    expect(users.body.map((u) => u.id).sort()).toEqual([B.admin.id, B.standard.id].sort());
    const list = await call<RecordListResponse>(api, `/records/Account?f.OwnerId.eq=${yamada}`, {
      token: adminB,
    });
    expect(list.body.totalCount).toBe(0);
    expect(await ownerOf(r.id)).toBe(yamada);
  });
});

describe('migration 0014', () => {
  /** Runs `fn` as the migration does and rolls everything back. */
  async function rolledBack(fn: (trx: Kysely<Database>) => Promise<void>) {
    const undo = new Error('rollback');
    await expect(
      owner.transaction().execute(async (trx) => {
        // Never wait long for (or behind) a running dev API.
        await sql`set local lock_timeout = '10s'`.execute(trx);
        await fn(trx);
        throw undo;
      }),
    ).rejects.toBe(undo);
  }

  it('gives an old object its system fields, FLS and layout item, once', async () => {
    await rolledBack(async (trx) => {
      const object = await trx
        .insertInto('object_definitions')
        .values({
          tenant_id: A.tenantId,
          api_name: `Old_${run}__c`,
          label_ja: '旧',
          label_en: 'Old',
          plural_ja: '旧',
          plural_en: 'Olds',
          is_custom: true,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const layout = await trx
        .insertInto('page_layouts')
        .values({
          tenant_id: A.tenantId,
          object_id: object.id,
          api_name: 'Old_Layout',
          label_ja: '旧',
          label_en: 'Old',
          is_default: true,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await addSystemFields(trx as unknown as Kysely<unknown>);
      await addSystemFields(trx as unknown as Kysely<unknown>);

      const columns = [
        'api_name',
        'label_ja',
        'label_en',
        'type',
        'system_column',
        'sort_order',
        'in_layout',
        'config',
        'is_custom',
        'required',
      ] as const;
      const fieldsOf = (objectId: string) =>
        trx
          .selectFrom('field_definitions')
          .select(columns)
          .where('object_id', '=', objectId)
          .where('system_column', 'is not', null)
          .orderBy('sort_order')
          .execute();
      const migrated = await fieldsOf(object.id);
      // The same as provisionSystemFields() gives a new object.
      expect(migrated).toEqual(await fieldsOf(Parent.id));
      expect(migrated.map((f) => f.api_name)).toEqual(SYSTEM);

      const permissionsOf = (objectId: string) =>
        trx
          .selectFrom('field_permissions as p')
          .innerJoin('field_definitions as f', 'f.id', 'p.field_id')
          .select(['f.api_name', 'p.profile_id', 'p.visible', 'p.read_only'])
          .where('f.object_id', '=', objectId)
          .where('f.system_column', 'is not', null)
          .orderBy('f.api_name')
          .orderBy('p.profile_id')
          .execute();
      expect(await permissionsOf(object.id)).toEqual(await permissionsOf(Parent.id));

      const items = await trx
        .selectFrom('page_layout_items as i')
        .innerJoin('field_definitions as f', 'f.id', 'i.field_id')
        .select('f.api_name')
        .where('i.layout_id', '=', layout.id)
        .execute();
      expect(items).toEqual([{ api_name: 'OwnerId' }]);
    });
  });

  it('blank owners become the creator, else an admin; existing owners stay; details follow', async () => {
    const parent = await create(Parent.apiName, { Name: '親' }, { ownerId: yamada });
    const child = await create(Child.apiName, { Name: '子', Parent__c: parent.id });
    const grand = await create(Grandchild.apiName, { Name: '孫', Child__c: child.id });
    const kept = await create('Account', { Name: '維持' }, { ownerId: sato });
    const byCreator = await create('Account', { Name: '作成者' }, { ownerId: sato }, standard);
    const byAdmin = await create('Account', { Name: '管理者' }, { ownerId: sato }, standard);

    await rolledBack(async (trx) => {
      const db = trx as unknown as Kysely<unknown>;
      await sql`alter table records alter owner_id drop not null, alter created_by drop not null`.execute(
        trx,
      );
      await sql`update records set owner_id = null where id in (${byCreator.id}, ${byAdmin.id})`.execute(
        trx,
      );
      await sql`update records set created_by = null where id = ${byAdmin.id}`.execute(trx);
      await sql`update records set owner_id = ${sato} where id in (${child.id}, ${grand.id})`.execute(
        trx,
      );
      await backfillOwners(db);
      await syncDetailOwners(db);
      const rows = await trx
        .selectFrom('records')
        .select(['id', 'owner_id'])
        .where('id', 'in', [kept.id, byCreator.id, byAdmin.id, child.id, grand.id])
        .execute();
      expect(Object.fromEntries(rows.map((r) => [r.id, r.owner_id]))).toEqual({
        [kept.id]: sato,
        [byCreator.id]: A.standard.id,
        [byAdmin.id]: A.admin.id,
        [child.id]: yamada,
        [grand.id]: yamada,
      });
    });
  });
});
