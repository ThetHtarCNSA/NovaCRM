/**
 * List view APIs (Milestone 4-C): GET /navigation/tabs, GET /records/:object/describe,
 * totalCount of the list, and sorting by type (numbers numerically, text with
 * the ICU Japanese collation). Real Nest app + PostgreSQL. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type {
  FieldDetail,
  Navigation,
  ObjectDetail,
  RecordDetail,
  RecordListResponse,
  RecordObjectDescribe,
} from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../../common/password';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import { withTenant } from '../../database/tenant-context';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  loginToken,
  startApi,
  TEST_PASSWORD,
  type TenantFixture,
} from '../../test/api-harness';

const env = getEnv();
const owner: Kysely<Database> = createDatabase(env.DATABASE_URL, 2);
const run = randomUUID().slice(0, 8);

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;
let readOnlyA: string;
let adminB: string;

let counter = 0;
const uniqueName = () => `Lv_${run}_${++counter}`;
const recPath = (o: string) => `/records/${encodeURIComponent(o)}`;

async function createObject(body: Record<string, unknown> = {}): Promise<ObjectDetail> {
  const res = await call<ObjectDetail>(api, '/metadata/objects', {
    method: 'POST',
    token: adminA,
    body: {
      apiName: uniqueName(),
      labelJa: 'テスト',
      labelEn: 'Test',
      pluralJa: 'テスト一覧',
      pluralEn: 'Tests',
      deploymentStatus: 'deployed',
      hasTab: true,
      ...body,
    },
  });
  if (res.status !== 201) throw new Error(`create object failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function addField(o: string, body: Record<string, unknown>): Promise<FieldDetail> {
  const res = await call<FieldDetail>(api, `/metadata/objects/${encodeURIComponent(o)}/fields`, {
    method: 'POST',
    token: adminA,
    body: { labelJa: '項目', labelEn: 'Field', ...body },
  });
  if (res.status !== 201) throw new Error(`create field failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function created(o: string, data: Record<string, unknown>): Promise<RecordDetail> {
  const res = await call<RecordDetail>(api, recPath(o), {
    method: 'POST',
    token: adminA,
    body: { data },
  });
  if (res.status !== 201) throw new Error(`create record failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

const list = (o: string, query = '', token = adminA) =>
  call<RecordListResponse>(api, `${recPath(o)}${query}`, { token });
const describeObject = (o: string, token = adminA) =>
  call<RecordObjectDescribe>(api, `${recPath(o)}/describe`, { token });
const tabs = async (token: string) => {
  const res = await call<Navigation>(api, '/navigation/tabs', { token });
  expect(res.status).toBe(200);
  return res.body.tabs;
};

beforeAll(async () => {
  A = await createTenantFixture(owner, `listview-${run}-a`);
  B = await createTenantFixture(owner, `listview-${run}-b`);
  const passwordHash = await hashPassword(TEST_PASSWORD);
  await withTenant(owner, A.tenantId, (trx) =>
    trx
      .insertInto('users')
      .values({
        tenant_id: A.tenantId,
        email: `readonly@listview-${run}-a.test`,
        last_name: 'readonly',
        profile_id: A.profileIds.get('read_only')!,
        password_hash: passwordHash,
      })
      .execute(),
  );
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  readOnlyA = await loginToken(api, `readonly@listview-${run}-a.test`);
  adminB = await loginToken(api, B.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `listview-${run}-%`).execute();
  await owner.destroy();
});

// ----------------------------------------------------------------------------------------

describe('GET /navigation/tabs', () => {
  it('lists the standard objects first, for every profile', async () => {
    for (const token of [adminA, standardA, readOnlyA]) {
      const names = (await tabs(token)).map((t) => t.apiName);
      expect(names.slice(0, 4)).toEqual(['Account', 'Contact', 'Lead', 'Opportunity']);
    }
    const account = (await tabs(standardA)).find((t) => t.apiName === 'Account');
    expect(account).toMatchObject({ pluralJa: '取引先', inDevelopment: false });
  });

  it('In Development objects: admins only, flagged; deployed: everyone with read', async () => {
    const dev = await createObject({ deploymentStatus: 'in_development' });
    const adminTab = (await tabs(adminA)).find((t) => t.apiName === dev.apiName);
    expect(adminTab).toMatchObject({ inDevelopment: true, pluralJa: 'テスト一覧' });
    expect((await tabs(standardA)).map((t) => t.apiName)).not.toContain(dev.apiName);

    const res = await call(api, `/metadata/objects/${dev.apiName}`, {
      method: 'PATCH',
      token: adminA,
      body: { deploymentStatus: 'deployed' },
    });
    expect(res.status).toBe(200);
    const deployed = (await tabs(standardA)).find((t) => t.apiName === dev.apiName);
    expect(deployed?.inDevelopment).toBe(false);
    expect((await tabs(readOnlyA)).map((t) => t.apiName)).toContain(dev.apiName);
  });

  it('hides objects without a tab, and objects the profile cannot read', async () => {
    const noTab = await createObject({ hasTab: false });
    expect((await tabs(adminA)).map((t) => t.apiName)).not.toContain(noTab.apiName);

    const secret = await createObject();
    await owner
      .updateTable('object_permissions')
      .set({ can_read: false, can_create: false, can_edit: false, can_delete: false })
      .where('profile_id', '=', A.profileIds.get('standard_user')!)
      .where('object_id', '=', secret.id)
      .execute();
    expect((await tabs(standardA)).map((t) => t.apiName)).not.toContain(secret.apiName);
    expect((await tabs(adminA)).map((t) => t.apiName)).toContain(secret.apiName);
  });

  it("tenant B never sees tenant A's objects", async () => {
    const mine = await createObject();
    expect((await tabs(adminB)).map((t) => t.apiName)).not.toContain(mine.apiName);
  });
});

// ----------------------------------------------------------------------------------------

describe('GET /records/:object/describe', () => {
  let o: ObjectDetail;
  let target: ObjectDetail;

  beforeAll(async () => {
    target = await createObject();
    o = await createObject();
    const standard = A.profileIds.get('standard_user')!;
    await addField(o.apiName, { apiName: 'Amount', type: 'currency', required: true });
    await addField(o.apiName, {
      apiName: 'Notes',
      type: 'long_text_area',
      settings: { length: 1000, visible_lines: 4 },
    });
    await addField(o.apiName, {
      apiName: 'Stage',
      type: 'picklist',
      picklistValues: ['Open', 'Closed'],
      helpText: 'ステージ',
    });
    await addField(o.apiName, {
      apiName: 'Parent',
      type: 'lookup',
      settings: { related_object_id: target.id },
    });
    await addField(o.apiName, {
      apiName: 'Secret',
      type: 'text',
      fieldPermissions: [{ profileId: standard, visible: false, readOnly: false }],
    });
    await addField(o.apiName, {
      apiName: 'Locked',
      type: 'text',
      fieldPermissions: [{ profileId: standard, visible: true, readOnly: true }],
    });
    await addField(o.apiName, { apiName: 'Off', type: 'email', addToLayout: false });
    await addField(o.apiName, { apiName: 'Site', type: 'url' });
    await addField(o.apiName, { apiName: 'Mail', type: 'email' });
    // Layout order: Stage, Name, Notes, Parent, Amount, Secret, Locked, Site, Mail.
    const layout = await call(api, `/metadata/objects/${o.apiName}/layout`, {
      method: 'PUT',
      token: adminA,
      body: {
        fields: [
          'Stage__c',
          'Name',
          'Notes__c',
          'Parent__c',
          'Amount__c',
          'Secret__c',
          'Locked__c',
          'Site__c',
          'Mail__c',
        ],
      },
    });
    expect(layout.status).toBe(200);
  });

  it('gives object info, every visible field in layout order and the list columns', async () => {
    const res = await describeObject(o.apiName);
    expect(res.status).toBe(200);
    const d = res.body;
    expect(d).toMatchObject({
      apiName: o.apiName,
      pluralJa: 'テスト一覧',
      isCustom: true,
      deploymentStatus: 'deployed',
      recordNameType: 'text',
      permissions: { read: true, create: true, edit: true, delete: true },
    });
    expect(d.fields.map((f) => f.apiName)).toEqual([
      'Stage__c',
      'Name',
      'Notes__c',
      'Parent__c',
      'Amount__c',
      'Secret__c',
      'Locked__c',
      'Site__c',
      'Mail__c',
      'Off__c',
      'OwnerId',
      'CreatedById',
      'CreatedDate',
      'LastModifiedById',
      'LastModifiedDate',
    ]);
    // Name first; multi-line text skipped; 6 columns.
    expect(d.listColumns).toEqual([
      'Name',
      'Stage__c',
      'Parent__c',
      'Amount__c',
      'Secret__c',
      'Locked__c',
    ]);

    const field = (name: string) => d.fields.find((f) => f.apiName === name)!;
    expect(field('Name')).toMatchObject({
      isNameField: true,
      isCustom: false,
      required: true,
      readOnly: false,
    });
    expect(field('Amount__c').isCustom).toBe(true);
    expect(field('Amount__c')).toMatchObject({ type: 'currency', required: true, sortable: true });
    expect(field('Notes__c')).toMatchObject({ visibleLines: 4, sortable: false });
    expect(field('Stage__c')).toMatchObject({ helpText: 'ステージ', layoutOrder: 0 });
    expect(field('Stage__c').picklistValues.map((v) => v.apiName)).toEqual(['Open', 'Closed']);
    expect(field('Parent__c').relatedObject).toEqual({
      apiName: target.apiName,
      labelJa: 'テスト',
      labelEn: 'Test',
      readable: true,
    });
    expect(field('Off__c').layoutOrder).toBeNull();
  });

  it('applies the profile: permissions, hidden and read-only fields', async () => {
    const std = (await describeObject(o.apiName, standardA)).body;
    expect(std.permissions).toEqual({ read: true, create: true, edit: true, delete: false });
    expect(std.fields.map((f) => f.apiName)).not.toContain('Secret__c');
    expect(std.fields.find((f) => f.apiName === 'Locked__c')?.readOnly).toBe(true);
    expect(std.listColumns).toEqual([
      'Name',
      'Stage__c',
      'Parent__c',
      'Amount__c',
      'Locked__c',
      'Site__c',
    ]);

    const ro = (await describeObject(o.apiName, readOnlyA)).body;
    expect(ro.permissions).toEqual({ read: true, create: false, edit: false, delete: false });
  });

  it('auto-numbered record names are read-only and not required', async () => {
    const auto = await createObject({
      recordNameType: 'auto_number',
      autoNumberFormat: 'N-{0000}',
    });
    const name = (await describeObject(auto.apiName)).body.fields.find((f) => f.isNameField);
    expect(name).toMatchObject({ type: 'auto_number', readOnly: true, required: false });
  });

  it('lookups to objects the caller cannot read are not sortable', async () => {
    await owner
      .updateTable('object_permissions')
      .set({ can_read: false, can_create: false, can_edit: false, can_delete: false })
      .where('profile_id', '=', A.profileIds.get('standard_user')!)
      .where('object_id', '=', target.id)
      .execute();
    const parent = (await describeObject(o.apiName, standardA)).body.fields.find(
      (f) => f.apiName === 'Parent__c',
    );
    expect(parent).toMatchObject({ sortable: false, relatedObject: { readable: false } });
    expect((await describeObject(target.apiName, standardA)).status).toBe(403);
  });

  it('standard objects work the same way', async () => {
    const d = (await describeObject('opportunity', standardA)).body;
    expect(d.apiName).toBe('Opportunity');
    expect(d.isCustom).toBe(false);
    expect(d.listColumns[0]).toBe('Name');
    const account = d.fields.find((f) => f.apiName === 'Account');
    expect(account?.relatedObject?.apiName).toBe('Account');
    expect(d.fields.every((f) => f.isCustom === false)).toBe(true);
  });

  it('404 for In Development objects (non-admins), unknown objects and other tenants', async () => {
    const dev = await createObject({ deploymentStatus: 'in_development' });
    expect((await describeObject(dev.apiName, standardA)).status).toBe(404);
    expect((await describeObject(dev.apiName)).status).toBe(200);
    expect((await describeObject('Nope__c')).status).toBe(404);
    expect((await describeObject(o.apiName, adminB)).status).toBe(404);
  });
});

// ----------------------------------------------------------------------------------------

describe('list: totalCount and sorting by type', () => {
  let o: ObjectDetail;

  beforeAll(async () => {
    o = await createObject();
    await addField(o.apiName, {
      apiName: 'Num',
      type: 'number',
      settings: { length: 16, decimal_places: 2 },
    });
    await addField(o.apiName, {
      apiName: 'Money',
      type: 'currency',
      settings: { length: 16, decimal_places: 2 },
    });
    await addField(o.apiName, {
      apiName: 'Pct',
      type: 'percent',
      settings: { length: 16, decimal_places: 2 },
    });
    await addField(o.apiName, { apiName: 'Word', type: 'text' });
    const samples: [string, string, string][] = [
      ['100', 'Banana', 'あ'],
      ['9', 'apple', 'ウ'],
      ['1000', 'cherry', 'イ'],
      ['20', 'Apple2', 'か'],
    ];
    for (const [i, [n, word, kana]] of samples.entries()) {
      await created(o.apiName, {
        Name: `${kana} ${i}`,
        Num__c: n,
        Money__c: n,
        Pct__c: n,
        Word__c: word,
      });
    }
  });

  it.each(['Num__c', 'Money__c', 'Pct__c'])(
    'sorts %s numerically ("9" before "100")',
    async (key) => {
      const values = async (dir: string) =>
        (await list(o.apiName, `?sort=${key}&dir=${dir}`)).body.records.map(
          (r) => r.fields[key]?.value,
        );
      expect(await values('asc')).toEqual(['9', '20', '100', '1000']);
      expect(await values('desc')).toEqual(['1000', '100', '20', '9']);
    },
  );

  it('sorts text with the Japanese collation (case-insensitive, kana in reading order)', async () => {
    const words = (await list(o.apiName, '?sort=Word__c&dir=asc')).body.records.map(
      (r) => r.fields.Word__c?.value,
    );
    expect(words).toEqual(['apple', 'Apple2', 'Banana', 'cherry']);
    const names = (await list(o.apiName, '?sort=Name&dir=asc')).body.records.map((r) => r.name);
    expect(names).toEqual(['あ 0', 'イ 2', 'ウ 1', 'か 3']);
  });

  it('pages through text sorts with the cursor', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: { body: RecordListResponse } = await list(
        o.apiName,
        `?sort=Word__c&limit=1${cursor ? `&cursor=${cursor}` : ''}`,
      );
      seen.push(...res.body.records.map((r) => String(r.fields.Word__c?.value)));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(['apple', 'Apple2', 'Banana', 'cherry']);
  });

  it('totalCount counts every matching row, on every page', async () => {
    const first = await list(o.apiName, '?limit=1');
    expect(first.body.totalCount).toBe(4);
    const second = await list(o.apiName, `?limit=1&cursor=${first.body.nextCursor}`);
    expect(second.body.totalCount).toBe(4);
    expect((await list(o.apiName, '?q=apple')).body.totalCount).toBe(2);
    expect((await list(o.apiName, '?q=zzz')).body).toMatchObject({
      records: [],
      totalCount: 0,
      nextCursor: null,
    });
  });
});
