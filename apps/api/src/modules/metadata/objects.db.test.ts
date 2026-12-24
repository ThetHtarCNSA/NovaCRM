/**
 * Object Manager API (/metadata/objects): admin-only access, naming rules,
 * duplicates, what POST creates (name field, layout, permissions), PATCH
 * rules (api_name fixed, standard objects: labels/help only), DELETE rules
 * (standard protected, refused while referenced), tenant isolation and the
 * error shape. Real Nest app + PostgreSQL with the RLS app role.
 * Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type { ObjectDetail, ObjectSummary } from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../../common/password';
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

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;
let readOnlyA: string;
let adminB: string;

/** A unique custom object base name for this test run. */
let counter = 0;
const uniqueName = (prefix = 'Obj') => `${prefix}_${run}_${++counter}`;

const baseBody = (apiName: string) => ({
  apiName,
  labelJa: '請求書',
  labelEn: 'Invoice',
  pluralJa: '請求書',
  pluralEn: 'Invoices',
});

async function createObject(
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<ObjectDetail> {
  const res = await call<ObjectDetail>(api, '/metadata/objects', {
    method: 'POST',
    token,
    body: { ...baseBody(uniqueName()), ...overrides },
  });
  if (res.status !== 201) throw new Error(`create failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

const objectPath = (apiName: string) => `/metadata/objects/${encodeURIComponent(apiName)}`;

/** Adds a lookup field on `fromObjectId` pointing at `toObjectId` (owner connection). */
async function addLookup(tenantId: string, fromObjectId: string, toObjectId: string, api: string) {
  await owner
    .insertInto('field_definitions')
    .values({
      tenant_id: tenantId,
      object_id: fromObjectId,
      api_name: api,
      label_ja: '参照',
      label_en: 'Ref',
      type: 'lookup',
      is_custom: true,
      config: JSON.stringify({ related_object_id: toObjectId, on_delete: 'clear' }),
    })
    .execute();
}

beforeAll(async () => {
  A = await createTenantFixture(owner, `objects-${run}-a`);
  B = await createTenantFixture(owner, `objects-${run}-b`);
  const readOnlyEmail = `readonly@objects-${run}-a.test`;
  await owner
    .insertInto('users')
    .values({
      tenant_id: A.tenantId,
      email: readOnlyEmail,
      last_name: 'readonly',
      profile_id: A.profileIds.get('read_only')!,
      password_hash: await hashPassword(TEST_PASSWORD),
    })
    .execute();
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  readOnlyA = await loginToken(api, readOnlyEmail);
  adminB = await loginToken(api, B.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `objects-${run}-%`).execute();
  await owner.destroy();
});

describe('access control', () => {
  const endpoints: [string, string][] = [
    ['GET', '/metadata/objects'],
    ['GET', '/metadata/objects/Account'],
    ['POST', '/metadata/objects'],
    ['PATCH', '/metadata/objects/Account'],
    ['DELETE', '/metadata/objects/Account'],
  ];

  it.each(endpoints)('%s %s without a session → 401', async (method, path) => {
    expect((await call(api, path, { method })).status).toBe(401);
  });

  it.each(endpoints)('%s %s as a standard or read-only user → 403', async (method, path) => {
    for (const token of [standardA, readOnlyA]) {
      const res = await call(api, path, { method, token, body: {} });
      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        code: 'AUTH_FORBIDDEN',
        message: {
          ja: 'この操作を行う権限がありません。',
          en: 'You do not have permission to do this.',
        },
        details: null,
      });
    }
  });

  it('a standard user cannot create an object (nothing is written)', async () => {
    const name = uniqueName('Blocked');
    const res = await call(api, '/metadata/objects', {
      method: 'POST',
      token: standardA,
      body: baseBody(name),
    });
    expect(res.status).toBe(403);
    const rows = await owner
      .selectFrom('object_definitions')
      .select('id')
      .where('api_name', '=', `${name}__c`)
      .execute();
    expect(rows).toEqual([]);
  });
});

describe('POST /metadata/objects', () => {
  it('creates a custom object with a Text name field, layout and permissions', async () => {
    const name = uniqueName('Invoice');
    const res = await call<ObjectDetail>(api, '/metadata/objects', {
      method: 'POST',
      token: adminA,
      body: {
        ...baseBody(name),
        description: '請求書の管理',
        allowReports: true,
        trackFieldHistory: true,
        deploymentStatus: 'deployed',
        allowSearch: true,
        hasTab: true,
        color: '#0b5cab',
        helpType: 'url',
        helpUrl: 'https://help.example.co.jp/invoice',
      },
    });
    expect(res.status).toBe(201);
    const o = res.body;
    expect(o).toMatchObject({
      apiName: `${name}__c`,
      isCustom: true,
      labelJa: '請求書',
      description: '請求書の管理',
      recordNameType: 'text',
      recordNameLabelJa: '名前',
      allowReports: true,
      allowActivities: false,
      trackFieldHistory: true,
      allowSharing: true,
      deploymentStatus: 'deployed',
      allowSearch: true,
      hasTab: true,
      color: '#0B5CAB',
      helpType: 'url',
      helpUrl: 'https://help.example.co.jp/invoice',
    });
    expect(o.fields.map((f) => f.apiName)).toEqual([
      'Name',
      'OwnerId',
      'CreatedById',
      'CreatedDate',
      'LastModifiedById',
      'LastModifiedDate',
    ]);
    expect(o.fields[0]).toMatchObject({
      apiName: 'Name',
      type: 'text',
      isNameField: true,
      isCustom: false,
      required: true,
      length: 255,
      labelJa: '名前',
      labelEn: 'Name',
    });
    expect(o.layout).toMatchObject({
      apiName: `${name}_Layout`,
      items: [{ fieldApiName: 'Name' }, { fieldApiName: 'OwnerId' }],
    });

    const objectPerms = await owner
      .selectFrom('object_permissions as op')
      .innerJoin('profiles as p', 'p.id', 'op.profile_id')
      .select(['p.api_name', 'op.can_read', 'op.can_create', 'op.can_edit', 'op.can_delete'])
      .where('op.object_id', '=', o.id)
      .orderBy('p.api_name')
      .execute();
    expect(objectPerms).toEqual([
      {
        api_name: 'read_only',
        can_read: true,
        can_create: false,
        can_edit: false,
        can_delete: false,
      },
      {
        api_name: 'standard_user',
        can_read: true,
        can_create: true,
        can_edit: true,
        can_delete: false,
      },
      {
        api_name: 'system_administrator',
        can_read: true,
        can_create: true,
        can_edit: true,
        can_delete: true,
      },
    ]);

    const fieldPerms = await owner
      .selectFrom('field_permissions as fp')
      .innerJoin('profiles as p', 'p.id', 'fp.profile_id')
      .select(['p.api_name', 'fp.visible', 'fp.read_only'])
      .where('fp.field_id', '=', o.fields[0]!.id)
      .orderBy('p.api_name')
      .execute();
    expect(fieldPerms).toEqual([
      { api_name: 'read_only', visible: true, read_only: true },
      { api_name: 'standard_user', visible: true, read_only: false },
      { api_name: 'system_administrator', visible: true, read_only: false },
    ]);
  });

  it('creates an Auto Number name field (read-only for every profile)', async () => {
    const o = await createObject(adminA, {
      recordNameType: 'auto_number',
      recordNameLabelJa: '請求書番号',
      recordNameLabelEn: 'Invoice No.',
      autoNumberFormat: 'INV-{YYYY}-{0000}',
      autoNumberStart: 1000,
    });
    expect(o).toMatchObject({
      recordNameType: 'auto_number',
      autoNumberFormat: 'INV-{YYYY}-{0000}',
      autoNumberNext: 1000,
    });
    expect(o.fields[0]).toMatchObject({
      apiName: 'Name',
      type: 'auto_number',
      labelJa: '請求書番号',
      labelEn: 'Invoice No.',
      config: expect.objectContaining({
        display_format: 'INV-{YYYY}-{0000}',
        starting_number: 1000,
      }),
    });
    const perms = await owner
      .selectFrom('field_permissions')
      .select('read_only')
      .where('field_id', '=', o.fields[0]!.id)
      .execute();
    expect(perms).toHaveLength(3);
    expect(perms.every((p) => p.read_only)).toBe(true);
  });

  it.each([
    ['upper-case suffix', (base: string) => `${base}__C`],
    ['lower-case suffix', (base: string) => `${base}__c`],
    ['surrounding spaces', (base: string) => `  ${base}  `],
  ])('normalizes the API name (%s) to <base>__c', async (_label, input) => {
    const base = uniqueName('Norm');
    const o = await createObject(adminA, { apiName: input(base) });
    expect(o.apiName).toBe(`${base}__c`);
  });

  it.each([
    '1Invoice',
    '_Invoice',
    'Invoice_',
    'Sales__Order',
    'Invoice__c__c',
    'In voice',
    'Invoice-1',
    '請求書',
    'A'.repeat(41),
    '',
  ])('refuses the API name %j (400 FIELD_API_NAME_INVALID)', async (apiName) => {
    const res = await call(api, '/metadata/objects', {
      method: 'POST',
      token: adminA,
      body: baseBody(apiName),
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(fieldErrors(res.body)).toEqual([
      expect.objectContaining({ path: 'apiName', code: 'FIELD_API_NAME_INVALID' }),
    ]);
  });

  it('accepts a 40-character name', async () => {
    const name = `L${run}`.padEnd(40, 'x');
    const o = await createObject(adminA, { apiName: name });
    expect(o.apiName).toBe(`${name}__c`);
  });

  it('refuses a duplicate API name, ignoring case (409, nothing written)', async () => {
    const o = await createObject(adminA);
    for (const apiName of [o.apiName, o.apiName.toLowerCase(), o.apiName.toUpperCase()]) {
      const res = await call(api, '/metadata/objects', {
        method: 'POST',
        token: adminA,
        body: baseBody(apiName),
      });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        code: 'OBJECT_API_NAME_TAKEN',
        message: {
          ja: 'この API 参照名のオブジェクトは既に存在します。',
          en: 'An object with this API name already exists.',
        },
      });
      expect(fieldErrors(res.body)).toEqual([
        expect.objectContaining({ path: 'apiName', code: 'OBJECT_API_NAME_TAKEN' }),
      ]);
    }
    const count = await owner
      .selectFrom('object_definitions')
      .select(({ fn }) => fn.countAll<string>().as('n'))
      .where('tenant_id', '=', A.tenantId)
      .where((eb) => eb(eb.fn('lower', ['api_name']), '=', o.apiName.toLowerCase()))
      .executeTakeFirstOrThrow();
    expect(Number(count.n)).toBe(1);
  });

  it('the database refuses a case-only duplicate too', async () => {
    const o = await createObject(adminA);
    await expect(
      owner
        .insertInto('object_definitions')
        .values({
          tenant_id: A.tenantId,
          api_name: o.apiName.toUpperCase().replace(/__C$/, '__c'),
          label_ja: 'x',
          label_en: 'x',
          plural_ja: 'x',
          plural_en: 'x',
          is_custom: true,
        })
        .execute(),
    ).rejects.toThrow(/object_definitions_api_name_ci/);
  });

  it('validates colors, help URLs and auto number formats', async () => {
    const cases: [Record<string, unknown>, string, string][] = [
      [{ color: 'red' }, 'color', 'FIELD_INVALID_COLOR'],
      [{ color: '#FFF' }, 'color', 'FIELD_INVALID_COLOR'],
      [{ helpType: 'url', helpUrl: 'javascript:alert(1)' }, 'helpUrl', 'FIELD_INVALID_URL'],
      [{ helpType: 'url', helpUrl: 'http://example.com' }, 'helpUrl', 'FIELD_INVALID_URL'],
      [{ helpUrl: 'data:text/html,x' }, 'helpUrl', 'FIELD_INVALID_URL'],
      [{ helpType: 'url' }, 'helpUrl', 'FIELD_REQUIRED'],
      [{ recordNameType: 'auto_number' }, 'autoNumberFormat', 'FIELD_REQUIRED'],
      [
        { recordNameType: 'auto_number', autoNumberFormat: 'INV-0000' },
        'autoNumberFormat',
        'FIELD_INVALID_AUTO_NUMBER_FORMAT',
      ],
    ];
    for (const [overrides, path, code] of cases) {
      const res = await call(api, '/metadata/objects', {
        method: 'POST',
        token: adminA,
        body: { ...baseBody(uniqueName()), ...overrides },
      });
      expect(res.status, JSON.stringify(overrides)).toBe(400);
      expect(fieldErrors(res.body)).toEqual([expect.objectContaining({ path, code })]);
    }
  });

  it('refuses settings that do not exist (e.g. isCustom)', async () => {
    const res = await call(api, '/metadata/objects', {
      method: 'POST',
      token: adminA,
      body: { ...baseBody(uniqueName()), isCustom: false },
    });
    expect(res.status).toBe(400);
    expect(fieldErrors(res.body)).toEqual([
      expect.objectContaining({ path: 'isCustom', code: 'FIELD_UNKNOWN' }),
    ]);
  });
});

describe('GET /metadata/objects', () => {
  it('lists standard and custom objects of the tenant only', async () => {
    const mine = await createObject(adminA);
    const theirs = await createObject(adminB);
    const res = await call<ObjectSummary[]>(api, '/metadata/objects', { token: adminA });
    expect(res.status).toBe(200);
    const names = res.body.map((o) => o.apiName);
    expect(names).toEqual(expect.arrayContaining(['Account', 'Contact', 'Lead', 'Opportunity']));
    expect(names).toContain(mine.apiName);
    expect(names).not.toContain(theirs.apiName);
    // Standard objects first.
    expect(res.body[0]!.isCustom).toBe(false);
  });

  it('counts the fields of each object', async () => {
    const mine = await createObject(adminA);
    const res = await call<ObjectSummary[]>(api, '/metadata/objects', { token: adminA });
    const created = res.body.find((o) => o.apiName === mine.apiName);
    // A new custom object has its record-name field and the 5 system fields.
    expect(created?.fieldCount).toBe(6);
    for (const summary of res.body.filter((o) => !o.isCustom)) {
      const detail = await call<ObjectDetail>(api, objectPath(summary.apiName), { token: adminA });
      expect(summary.fieldCount).toBe(detail.body.fields.length);
    }
  });

  it('finds an object by api_name ignoring case, with fields and layout', async () => {
    for (const apiName of ['Opportunity', 'opportunity', 'OPPORTUNITY']) {
      const res = await call<ObjectDetail>(api, objectPath(apiName), { token: adminA });
      expect(res.status).toBe(200);
      expect(res.body.apiName).toBe('Opportunity');
      const stage = res.body.fields.find((f) => f.apiName === 'StageName');
      expect(stage?.picklistValues.length).toBeGreaterThan(0);
      expect(res.body.layout?.items.some((i) => i.fieldApiName === 'Name')).toBe(true);
    }
  });

  it.each(['NoSuch__c', 'bad name', "x'; drop table--"])('404 for %j', async (apiName) => {
    const res = await call(api, objectPath(apiName), { token: adminA });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });
});

describe('PATCH /metadata/objects/:apiName (custom)', () => {
  it('changes only the settings sent; api_name may be repeated but not changed', async () => {
    const o = await createObject(adminA);
    const res = await call<ObjectDetail>(api, objectPath(o.apiName.toLowerCase()), {
      method: 'PATCH',
      token: adminA,
      body: { apiName: o.apiName.toLowerCase(), labelEn: 'Bill', allowActivities: true },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      apiName: o.apiName,
      labelEn: 'Bill',
      labelJa: '請求書',
      allowActivities: true,
      allowReports: false,
    });

    const rename = await call(api, objectPath(o.apiName), {
      method: 'PATCH',
      token: adminA,
      body: { apiName: 'Other__c' },
    });
    expect(rename.status).toBe(400);
    expect(fieldErrors(rename.body)).toEqual([
      expect.objectContaining({ path: 'apiName', code: 'FIELD_NOT_EDITABLE' }),
    ]);
  });

  it('switches the record name Text -> Auto Number -> Text', async () => {
    const o = await createObject(adminA);
    const toAuto = await call<ObjectDetail>(api, objectPath(o.apiName), {
      method: 'PATCH',
      token: adminA,
      body: {
        recordNameType: 'auto_number',
        autoNumberFormat: 'A-{0000}',
        autoNumberStart: 5,
        recordNameLabelEn: 'Number',
      },
    });
    expect(toAuto.status).toBe(200);
    expect(toAuto.body).toMatchObject({ recordNameType: 'auto_number', autoNumberNext: 5 });
    expect(toAuto.body.fields[0]).toMatchObject({
      apiName: 'Name',
      type: 'auto_number',
      labelEn: 'Number',
      config: expect.objectContaining({ display_format: 'A-{0000}', starting_number: 5 }),
    });
    const perms = await owner
      .selectFrom('field_permissions')
      .select('read_only')
      .where('field_id', '=', o.fields[0]!.id)
      .execute();
    expect(perms.every((p) => p.read_only)).toBe(true);

    const toText = await call<ObjectDetail>(api, objectPath(o.apiName), {
      method: 'PATCH',
      token: adminA,
      body: { recordNameType: 'text' },
    });
    expect(toText.status).toBe(200);
    expect(toText.body).toMatchObject({ recordNameType: 'text', autoNumberFormat: null });
    expect(toText.body.fields[0]).toMatchObject({ type: 'text', length: 255 });
    expect(toText.body.fields[0]!.config).toEqual({});
  });

  it('checks rules on the merged settings', async () => {
    const o = await createObject(adminA);
    const noFormat = await call(api, objectPath(o.apiName), {
      method: 'PATCH',
      token: adminA,
      body: { recordNameType: 'auto_number' },
    });
    expect(noFormat.status).toBe(400);
    expect(fieldErrors(noFormat.body)).toEqual([
      expect.objectContaining({ path: 'autoNumberFormat', code: 'FIELD_REQUIRED' }),
    ]);
    const noUrl = await call(api, objectPath(o.apiName), {
      method: 'PATCH',
      token: adminA,
      body: { helpType: 'url' },
    });
    expect(fieldErrors(noUrl.body)).toEqual([
      expect.objectContaining({ path: 'helpUrl', code: 'FIELD_REQUIRED' }),
    ]);
  });
});

describe('PATCH /metadata/objects/:apiName (standard)', () => {
  it('changes labels, description and help', async () => {
    const res = await call<ObjectDetail>(api, objectPath('lead'), {
      method: 'PATCH',
      token: adminA,
      body: {
        labelJa: '見込み客',
        pluralEn: 'Prospects',
        description: 'x',
        helpType: 'url',
        helpUrl: 'https://example.com/lead',
      },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      apiName: 'Lead',
      labelJa: '見込み客',
      pluralEn: 'Prospects',
      helpUrl: 'https://example.com/lead',
    });
  });

  it('refuses other settings with 400 and lists them in details (nothing changes)', async () => {
    const res = await call(api, objectPath('Account'), {
      method: 'PATCH',
      token: adminA,
      body: { labelEn: 'Company', allowReports: false, hasTab: false, apiName: 'Company' },
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      code: 'OBJECT_STANDARD_SETTING_NOT_EDITABLE',
      message: {
        ja: '標準オブジェクトで変更できるのは表示ラベル、説明、ヘルプ設定のみです。',
        en: 'On a standard object, only the labels, description and help settings can be changed.',
      },
      details: { settings: ['apiName', 'allowReports', 'hasTab'] },
    });
    expect(fieldErrors(res.body).map((e) => [e.path, e.code])).toEqual([
      ['apiName', 'FIELD_NOT_EDITABLE'],
      ['allowReports', 'FIELD_NOT_EDITABLE'],
      ['hasTab', 'FIELD_NOT_EDITABLE'],
    ]);
    const row = await owner
      .selectFrom('object_definitions')
      .select(['label_en', 'allow_reports'])
      .where('id', '=', A.objectIds.get('Account')!)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ label_en: 'Account', allow_reports: true });
  });
});

describe('DELETE /metadata/objects/:apiName', () => {
  it('refuses to delete a standard object (409)', async () => {
    const res = await call(api, objectPath('Account'), { method: 'DELETE', token: adminA });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'OBJECT_STANDARD_PROTECTED',
      message: { en: 'Standard objects cannot be deleted.' },
    });
  });

  it('refuses while another object has a lookup to it (409 with the referencing fields)', async () => {
    const target = await createObject(adminA);
    await addLookup(A.tenantId, A.objectIds.get('Contact')!, target.id, 'Invoice_Ref__c');
    const res = await call(api, objectPath(target.apiName), { method: 'DELETE', token: adminA });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'OBJECT_IN_USE',
      details: {
        referencedBy: [
          {
            objectApiName: 'Contact',
            objectLabelJa: '取引先責任者',
            objectLabelEn: 'Contact',
            fieldApiName: 'Invoice_Ref__c',
            fieldLabelJa: '参照',
            fieldLabelEn: 'Ref',
            type: 'lookup',
          },
        ],
      },
    });
    expect((await call(api, objectPath(target.apiName), { token: adminA })).status).toBe(200);
  });

  it('deletes a custom object with everything that belongs to it (self-lookup allowed)', async () => {
    const o = await createObject(adminA);
    await addLookup(A.tenantId, o.id, o.id, 'Parent__c');
    const res = await call(api, objectPath(o.apiName.toUpperCase().replace(/__C$/, '__c')), {
      method: 'DELETE',
      token: adminA,
    });
    expect(res.status).toBe(204);
    expect((await call(api, objectPath(o.apiName), { token: adminA })).status).toBe(404);
    for (const table of ['field_definitions', 'page_layouts', 'object_permissions'] as const) {
      const rows = await owner
        .selectFrom(table)
        .select('id')
        .where('object_id', '=', o.id)
        .execute();
      expect(rows, table).toEqual([]);
    }
    const fieldPerms = await owner
      .selectFrom('field_permissions')
      .select('id')
      .where('field_id', '=', o.fields[0]!.id)
      .execute();
    expect(fieldPerms).toEqual([]);
  });
});

describe('tenant isolation', () => {
  it("tenant B cannot see, change or delete tenant A's object (404)", async () => {
    const o = await createObject(adminA);
    expect((await call(api, objectPath(o.apiName), { token: adminB })).status).toBe(404);
    expect(
      (
        await call(api, objectPath(o.apiName), {
          method: 'PATCH',
          token: adminB,
          body: { labelEn: 'hacked' },
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(api, objectPath(o.apiName), { method: 'DELETE', token: adminB })).status,
    ).toBe(404);
    const row = await owner
      .selectFrom('object_definitions')
      .select('label_en')
      .where('id', '=', o.id)
      .executeTakeFirstOrThrow();
    expect(row.label_en).toBe('Invoice');
  });

  it('the same API name can exist in two tenants', async () => {
    const name = uniqueName('Shared');
    const a = await createObject(adminA, { apiName: name });
    const b = await createObject(adminB, { apiName: name });
    expect(a.apiName).toBe(b.apiName);
    expect(a.id).not.toBe(b.id);
  });

  it("changing B's standard object leaves A's object with the same name untouched", async () => {
    await call(api, objectPath('Opportunity'), {
      method: 'PATCH',
      token: adminB,
      body: { labelEn: 'Deal' },
    });
    const rowA = await owner
      .selectFrom('object_definitions')
      .select('label_en')
      .where('id', '=', A.objectIds.get('Opportunity')!)
      .executeTakeFirstOrThrow();
    expect(rowA.label_en).toBe('Opportunity');
  });
});
