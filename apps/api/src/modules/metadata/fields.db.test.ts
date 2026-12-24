/**
 * Field API (/metadata/objects/:apiName/fields, /layout): admin-only access,
 * what POST creates (field, picklist values, field-level security, layout
 * item), the Salesforce rules per type (lookup, master-detail, roll-up,
 * formula, picklist, auto number, external lookup), PATCH rules (type and
 * api_name fixed, standard fields limited), DELETE rules (standard
 * protected, refused while a formula or roll-up uses the field), the page
 * layout PUT and tenant isolation. Real Nest app + PostgreSQL (RLS app role).
 * Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type { FieldDetail, ObjectDetail, PageLayoutSummary } from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import {
  type ApiHarness,
  call,
  type CallResult,
  createTenantFixture,
  fieldErrors,
  loginToken,
  startApi,
  type TenantFixture,
} from '../../test/api-harness';

const owner: Kysely<Database> = createDatabase(getEnv().DATABASE_URL, 2);
const run = randomUUID().slice(0, 8);

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;
let adminB: string;

let counter = 0;
const uniqueName = (prefix = 'Obj') => `${prefix}_${run}_${++counter}`;

const objectPath = (o: string) => `/metadata/objects/${encodeURIComponent(o)}`;
const fieldsPath = (o: string) => `${objectPath(o)}/fields`;
const fieldPath = (o: string, f: string) => `${fieldsPath(o)}/${encodeURIComponent(f)}`;

async function createObject(token = adminA): Promise<ObjectDetail> {
  const res = await call<ObjectDetail>(api, '/metadata/objects', {
    method: 'POST',
    token,
    body: {
      apiName: uniqueName(),
      labelJa: 'テスト',
      labelEn: 'Test',
      pluralJa: 'テスト',
      pluralEn: 'Tests',
    },
  });
  if (res.status !== 201) throw new Error(`create object failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

function postField(
  objectApiName: string,
  body: Record<string, unknown>,
  token = adminA,
): Promise<CallResult<FieldDetail>> {
  return call<FieldDetail>(api, fieldsPath(objectApiName), { method: 'POST', token, body });
}

/** POST that must succeed (201). */
async function addField(
  objectApiName: string,
  body: Record<string, unknown>,
): Promise<FieldDetail> {
  const res = await postField(objectApiName, { labelJa: '項目', labelEn: 'Field', ...body });
  if (res.status !== 201) throw new Error(`create field failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

function patchField(o: string, f: string, body: Record<string, unknown>, token = adminA) {
  return call<FieldDetail>(api, fieldPath(o, f), { method: 'PATCH', token, body });
}

function deleteField(o: string, f: string, token = adminA) {
  return call(api, fieldPath(o, f), { method: 'DELETE', token });
}

function putLayout(o: string, fields: string[], token = adminA) {
  return call<PageLayoutSummary>(api, `${objectPath(o)}/layout`, {
    method: 'PUT',
    token,
    body: { fields },
  });
}

const number = (apiName: string) => ({ apiName, type: 'number' });
const masterDetail = (apiName: string, masterId: string) => ({
  apiName,
  type: 'master_detail',
  settings: { related_object_id: masterId },
});
const errorCodes = (body: unknown) => fieldErrors(body).map((e) => `${e.path}:${e.code}`);

async function fieldRow(objectId: string, apiName: string) {
  return owner
    .selectFrom('field_definitions')
    .selectAll()
    .where('object_id', '=', objectId)
    .where('api_name', '=', apiName)
    .executeTakeFirst();
}

beforeAll(async () => {
  A = await createTenantFixture(owner, `fields-${run}-a`);
  B = await createTenantFixture(owner, `fields-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `fields-${run}-%`).execute();
  await owner.destroy();
});

describe('access control', () => {
  const endpoints: [string, string][] = [
    ['GET', '/metadata/objects/Account/fields/Phone'],
    ['POST', '/metadata/objects/Account/fields'],
    ['PATCH', '/metadata/objects/Account/fields/Phone'],
    ['DELETE', '/metadata/objects/Account/fields/Phone'],
    ['PUT', '/metadata/objects/Account/layout'],
  ];

  it.each(endpoints)('%s %s without a session → 401', async (method, path) => {
    expect((await call(api, path, { method })).status).toBe(401);
  });

  it.each(endpoints)('%s %s as a standard user → 403 AUTH_FORBIDDEN', async (method, path) => {
    const res = await call(api, path, { method, token: standardA, body: {} });
    expect(res.status).toBe(403);
    expect((res.body as { code: string }).code).toBe('AUTH_FORBIDDEN');
  });
});

describe('POST fields: basics', () => {
  it('creates a custom field with default FLS for every profile and a layout item', async () => {
    const obj = await createObject();
    const res = await postField(obj.apiName, {
      apiName: 'Amount',
      type: 'currency',
      labelJa: '金額',
      labelEn: 'Amount',
      helpText: '税込',
      defaultValue: '1000',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      apiName: 'Amount__c',
      type: 'currency',
      isCustom: true,
      required: false,
      length: 16,
      decimalPlaces: 0,
      defaultValue: '1000',
      helpText: '税込',
      inLayout: true,
      objectApiName: obj.apiName,
    });
    const flags = Object.fromEntries(
      res.body.fieldPermissions.map((p) => [p.profileApiName, [p.visible, p.readOnly]]),
    );
    expect(flags).toEqual({
      system_administrator: [true, false],
      standard_user: [true, false],
      read_only: [true, true],
    });

    const detail = (await call<ObjectDetail>(api, objectPath(obj.apiName), { token: adminA })).body;
    expect(detail.layout!.items.map((i) => i.fieldApiName)).toEqual([
      'Name',
      'Amount__c',
      'OwnerId',
    ]);
    const amount = detail.fields.find((f) => f.apiName === 'Amount__c')!;
    expect(amount.sortOrder).toBeGreaterThan(detail.fields.find((f) => f.isNameField)!.sortOrder);
  });

  it('GET returns the field (api names ignore case); unknown field → 404', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('Qty'));
    const res = await call<FieldDetail>(api, fieldPath(obj.apiName.toLowerCase(), 'qty__C'), {
      token: adminA,
    });
    expect(res.status).toBe(200);
    expect(res.body.apiName).toBe('Qty__c');
    expect((await call(api, fieldPath(obj.apiName, 'Nope__c'), { token: adminA })).status).toBe(
      404,
    );
  });

  it('stores explicit FLS (read-only implies visible); others get defaults', async () => {
    const obj = await createObject();
    const res = await postField(obj.apiName, {
      apiName: 'Secret',
      type: 'text',
      labelJa: '秘密',
      labelEn: 'Secret',
      fieldPermissions: [
        { profileId: A.profileIds.get('standard_user'), visible: false, readOnly: false },
        { profileId: A.profileIds.get('read_only'), visible: false, readOnly: true },
      ],
    });
    expect(res.status).toBe(201);
    const flags = Object.fromEntries(
      res.body.fieldPermissions.map((p) => [p.profileApiName, [p.visible, p.readOnly]]),
    );
    expect(flags).toEqual({
      system_administrator: [true, false],
      standard_user: [false, false],
      read_only: [true, true],
    });
  });

  it('computed types are read-only for every profile', async () => {
    const obj = await createObject();
    const field = await addField(obj.apiName, {
      apiName: 'Calc',
      type: 'formula',
      settings: { return_type: 'number', formula: '1 + 1' },
      fieldPermissions: [
        { profileId: A.profileIds.get('standard_user'), visible: true, readOnly: false },
      ],
    });
    expect(field.fieldPermissions.every((p) => p.readOnly)).toBe(true);
  });

  it('addToLayout: false keeps the field off the layout; required fields must be on it', async () => {
    const obj = await createObject();
    const hidden = await addField(obj.apiName, { ...number('Hidden'), addToLayout: false });
    expect(hidden.inLayout).toBe(false);
    const detail = (await call<ObjectDetail>(api, objectPath(obj.apiName), { token: adminA })).body;
    expect(detail.layout!.items.map((i) => i.fieldApiName)).toEqual(['Name', 'OwnerId']);

    const res = await postField(obj.apiName, {
      ...number('Req'),
      labelJa: '必須',
      labelEn: 'Req',
      required: true,
      addToLayout: false,
    });
    expect(res.status).toBe(400);
    expect(errorCodes(res.body)).toEqual(['addToLayout:FIELD_REQUIRED_IN_LAYOUT']);
  });

  it('duplicate api_name (any case) → 409 FIELD_API_NAME_TAKEN', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('Dup'));
    const res = await postField(obj.apiName, { ...number('dup__C'), labelJa: 'x', labelEn: 'x' });
    expect(res.status).toBe(409);
    expect((res.body as unknown as { code: string }).code).toBe('FIELD_API_NAME_TAKEN');
  });

  it('invalid body → 400 with field errors', async () => {
    const obj = await createObject();
    const res = await postField(obj.apiName, {
      apiName: 'bad name',
      type: 'text',
      labelJa: '',
      labelEn: 'x',
      settings: { length: 300 },
    });
    expect(res.status).toBe(400);
    expect(errorCodes(res.body)).toEqual(
      expect.arrayContaining(['apiName:FIELD_API_NAME_INVALID', 'labelJa:FIELD_REQUIRED']),
    );
  });

  it('unknown profile in fieldPermissions → 400 and nothing is written', async () => {
    const obj = await createObject();
    const res = await postField(obj.apiName, {
      ...number('Ghost'),
      labelJa: 'x',
      labelEn: 'x',
      fieldPermissions: [{ profileId: randomUUID(), visible: true, readOnly: false }],
    });
    expect(res.status).toBe(400);
    expect(errorCodes(res.body)).toEqual(['fieldPermissions.0.profileId:FIELD_INVALID_REFERENCE']);
    expect(await fieldRow(obj.id, 'Ghost__c')).toBeUndefined();
  });

  it('custom fields can be added to standard objects (Account)', async () => {
    const name = uniqueName('Rank');
    const field = await addField('Account', number(name));
    expect(field.objectApiName).toBe('Account');
  });

  it('unknown object → 404', async () => {
    const res = await postField('Nope__c', { ...number('X'), labelJa: 'x', labelEn: 'x' });
    expect(res.status).toBe(404);
  });

  it('external lookup is always refused: 400 FIELD_TYPE_DISABLED', async () => {
    const obj = await createObject();
    const res = await postField(obj.apiName, {
      apiName: 'Ext',
      type: 'external_lookup',
      labelJa: '外部',
      labelEn: 'External',
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      code: 'FIELD_TYPE_DISABLED',
      message: { en: 'This data type is not available (requires an external object).' },
    });
    expect(await fieldRow(obj.id, 'Ext__c')).toBeUndefined();
  });
});

describe('lookup', () => {
  it('points at another object (on_delete stored) or at its own object (self lookup)', async () => {
    const obj = await createObject();
    const toAccount = await addField(obj.apiName, {
      apiName: 'Account',
      type: 'lookup',
      settings: { related_object_id: A.objectIds.get('Account'), on_delete: 'restrict' },
    });
    expect(toAccount.config).toMatchObject({ on_delete: 'restrict' });
    const self = await addField(obj.apiName, {
      apiName: 'Parent',
      type: 'lookup',
      settings: { related_object_id: obj.id },
    });
    expect(self.config).toMatchObject({ related_object_id: obj.id, on_delete: 'clear' });
  });

  it('a required lookup must restrict the delete of the related record (on create and PATCH)', async () => {
    const obj = await createObject();
    const related_object_id = A.objectIds.get('Account');
    const body = (settings: Record<string, unknown>) => ({
      apiName: `Req${++counter}`,
      type: 'lookup',
      labelJa: 'x',
      labelEn: 'x',
      required: true,
      settings: { related_object_id, ...settings },
    });
    for (const settings of [{ on_delete: 'clear' }, {}]) {
      const res = await postField(obj.apiName, body(settings));
      expect(res.status).toBe(400);
      expect(errorCodes(res.body)).toEqual(['settings.on_delete:FIELD_LOOKUP_REQUIRED_RESTRICT']);
    }
    const ok = await postField(obj.apiName, body({ on_delete: 'restrict' }));
    expect(ok.status).toBe(201);
    const required = ok.body;

    // PATCH: on_delete → clear while required, or required → true while clear.
    const toClear = await patchField(obj.apiName, required.apiName, {
      settings: { on_delete: 'clear' },
    });
    expect(toClear.status).toBe(400);
    expect(errorCodes(toClear.body)).toEqual(['settings.on_delete:FIELD_LOOKUP_REQUIRED_RESTRICT']);
    const optional = await addField(obj.apiName, {
      apiName: 'Opt',
      type: 'lookup',
      settings: { related_object_id },
    });
    const toRequired = await patchField(obj.apiName, optional.apiName, { required: true });
    expect(toRequired.status).toBe(400);
    expect(errorCodes(toRequired.body)).toEqual([
      'settings.on_delete:FIELD_LOOKUP_REQUIRED_RESTRICT',
    ]);
    const both = await patchField(obj.apiName, optional.apiName, {
      required: true,
      settings: { on_delete: 'restrict' },
    });
    expect(both.status).toBe(200);
    // Not required any more: clear is allowed again.
    const back = await patchField(obj.apiName, optional.apiName, {
      required: false,
      settings: { on_delete: 'clear' },
    });
    expect(back.status).toBe(200);
  });

  it('related object must exist in this tenant', async () => {
    const obj = await createObject();
    for (const id of [randomUUID(), B.objectIds.get('Account')]) {
      const res = await postField(obj.apiName, {
        apiName: 'Ref',
        type: 'lookup',
        labelJa: 'x',
        labelEn: 'x',
        settings: { related_object_id: id },
      });
      expect(res.status).toBe(400);
      expect(errorCodes(res.body)).toEqual(['settings.related_object_id:FIELD_INVALID_REFERENCE']);
    }
  });

  it('related object is required; on_delete is clear | restrict', async () => {
    const obj = await createObject();
    const missing = await postField(obj.apiName, {
      apiName: 'Ref',
      type: 'lookup',
      labelJa: 'x',
      labelEn: 'x',
    });
    expect(missing.status).toBe(400);
    expect(errorCodes(missing.body)).toContain('settings.related_object_id:FIELD_REQUIRED');
    const bad = await postField(obj.apiName, {
      apiName: 'Ref',
      type: 'lookup',
      labelJa: 'x',
      labelEn: 'x',
      settings: { related_object_id: obj.id, on_delete: 'cascade' },
    });
    expect(bad.status).toBe(400);
  });
});

describe('master-detail', () => {
  it('is always required and stored as required', async () => {
    const master = await createObject();
    const detail = await createObject();
    const field = await addField(detail.apiName, masterDetail('Master', master.id));
    expect(field.required).toBe(true);
    expect((await fieldRow(detail.id, 'Master__c'))!.required).toBe(true);
  });

  it('only on custom objects', async () => {
    const master = await createObject();
    const res = await postField('Account', {
      ...masterDetail(uniqueName('Md'), master.id),
      labelJa: 'x',
      labelEn: 'x',
    });
    expect(res.status).toBe(400);
    expect(errorCodes(res.body)).toEqual(['type:FIELD_MASTER_DETAIL_CUSTOM_ONLY']);
  });

  it('GET object lists the lookups and master-details pointing at it (childRelationships)', async () => {
    const master = await createObject();
    const detail = await createObject();
    const other = await createObject();
    await addField(detail.apiName, masterDetail('Master', master.id));
    await addField(other.apiName, {
      apiName: 'Ref',
      type: 'lookup',
      settings: { related_object_id: master.id },
    });
    await addField(master.apiName, {
      apiName: 'Parent',
      type: 'lookup',
      settings: { related_object_id: master.id },
    });
    const res = await call<ObjectDetail>(api, objectPath(master.apiName), { token: adminA });
    expect(res.status).toBe(200);
    const byObject = new Map(
      [
        [detail.apiName, 'Master__c', 'master_detail'],
        [other.apiName, 'Ref__c', 'lookup'],
        [master.apiName, 'Parent__c', 'lookup'],
      ].map(([o, f, type]) => [`${o}.${f}`, type]),
    );
    expect(res.body.childRelationships).toHaveLength(3);
    for (const r of res.body.childRelationships) {
      expect(byObject.get(`${r.objectApiName}.${r.fieldApiName}`)).toBe(r.type);
      expect(r.objectId).toMatch(/^[0-9a-f-]{36}$/);
      expect(r.fieldLabelJa).toBe('項目');
    }
    // Nothing points at the detail object.
    const detailRes = await call<ObjectDetail>(api, objectPath(detail.apiName), { token: adminA });
    expect(detailRes.body.childRelationships).toEqual([]);
  });

  it('cannot point at its own object (a self lookup is fine, see above)', async () => {
    const obj = await createObject();
    const res = await postField(obj.apiName, {
      ...masterDetail('Self', obj.id),
      labelJa: 'x',
      labelEn: 'x',
    });
    expect(res.status).toBe(400);
    expect(errorCodes(res.body)).toEqual(['settings.related_object_id:FIELD_MASTER_DETAIL_SELF']);
  });

  it('master may be a standard object; at most 2 per object', async () => {
    const m1 = await createObject();
    const detail = await createObject();
    await addField(detail.apiName, masterDetail('Account', A.objectIds.get('Account')!));
    await addField(detail.apiName, masterDetail('M1', m1.id));
    const m2 = await createObject();
    const res = await postField(detail.apiName, {
      ...masterDetail('M2', m2.id),
      labelJa: 'x',
      labelEn: 'x',
    });
    expect(res.status).toBe(400);
    expect(errorCodes(res.body)).toEqual(['type:FIELD_MASTER_DETAIL_LIMIT']);
  });

  it('chains hold at most 3 objects (master → detail → subdetail)', async () => {
    const [top, mid, low, lower, above] = [
      await createObject(),
      await createObject(),
      await createObject(),
      await createObject(),
      await createObject(),
    ];
    await addField(mid.apiName, masterDetail('Top', top.id));
    await addField(low.apiName, masterDetail('Mid', mid.id)); // 3 levels: ok

    // A 4th level below …
    const below = await postField(lower.apiName, {
      ...masterDetail('Low', low.id),
      labelJa: 'x',
      labelEn: 'x',
    });
    expect(below.status).toBe(400);
    expect(errorCodes(below.body)).toEqual([
      'settings.related_object_id:FIELD_MASTER_DETAIL_TOO_DEEP',
    ]);
    // … or above the chain.
    const over = await postField(top.apiName, {
      ...masterDetail('Above', above.id),
      labelJa: 'x',
      labelEn: 'x',
    });
    expect(over.status).toBe(400);
    expect(errorCodes(over.body)).toEqual([
      'settings.related_object_id:FIELD_MASTER_DETAIL_TOO_DEEP',
    ]);
  });

  it('a standard master counts as a level', async () => {
    const mid = await createObject();
    const low = await createObject();
    const lower = await createObject();
    await addField(mid.apiName, masterDetail('Account', A.objectIds.get('Account')!));
    await addField(low.apiName, masterDetail('Mid', mid.id));
    const res = await postField(lower.apiName, {
      ...masterDetail('Low', low.id),
      labelJa: 'x',
      labelEn: 'x',
    });
    expect(errorCodes(res.body)).toEqual([
      'settings.related_object_id:FIELD_MASTER_DETAIL_TOO_DEEP',
    ]);
  });

  it('refuses a cycle', async () => {
    const a = await createObject();
    const b = await createObject();
    await addField(b.apiName, masterDetail('A', a.id));
    const res = await postField(a.apiName, {
      ...masterDetail('B', b.id),
      labelJa: 'x',
      labelEn: 'x',
    });
    expect(res.status).toBe(400);
    expect(errorCodes(res.body)).toEqual([
      'settings.related_object_id:FIELD_MASTER_DETAIL_CIRCULAR',
    ]);
  });

  it('PATCH required: false → 400; the database refuses a non-required master-detail', async () => {
    const master = await createObject();
    const detail = await createObject();
    await addField(detail.apiName, masterDetail('Master', master.id));
    const res = await patchField(detail.apiName, 'Master__c', { required: false });
    expect(res.status).toBe(400);
    expect(errorCodes(res.body)).toEqual(['required:FIELD_OPTION_NOT_ALLOWED']);
    await expect(
      owner
        .updateTable('field_definitions')
        .set({ required: false })
        .where('object_id', '=', detail.id)
        .where('api_name', '=', 'Master__c')
        .execute(),
    ).rejects.toThrow(/field_definitions_master_detail_required_check/);
  });

  it('the master object cannot be deleted while the relationship exists', async () => {
    const master = await createObject();
    const detail = await createObject();
    await addField(detail.apiName, masterDetail('Master', master.id));
    const res = await call(api, objectPath(master.apiName), { method: 'DELETE', token: adminA });
    expect(res.status).toBe(409);
  });
});

describe('roll-up summary', () => {
  async function masterWithChild(master?: { apiName: string; id: string }) {
    const parent = master ?? (await createObject());
    const child = await createObject();
    await addField(child.apiName, masterDetail('Parent', parent.id));
    await addField(child.apiName, number('Amount'));
    await addField(child.apiName, { apiName: 'Note', type: 'text' });
    return { parent, child };
  }

  it('COUNT and SUM on a custom master; field_to_aggregate stored with its exact api_name', async () => {
    const { parent, child } = await masterWithChild();
    const count = await addField(parent.apiName, {
      apiName: 'Children',
      type: 'roll_up_summary',
      settings: { summarized_object_id: child.id, function: 'COUNT' },
    });
    expect(count.config).toMatchObject({ function: 'COUNT' });
    const sum = await addField(parent.apiName, {
      apiName: 'Total',
      type: 'roll_up_summary',
      settings: {
        summarized_object_id: child.id,
        function: 'SUM',
        field_to_aggregate: 'amount__C',
      },
    });
    expect(sum.config).toMatchObject({ field_to_aggregate: 'Amount__c' });
    expect(sum.fieldPermissions.every((p) => p.readOnly)).toBe(true);
  });

  it('works on a standard master (Account) of a custom child', async () => {
    const account = { apiName: 'Account', id: A.objectIds.get('Account')! };
    const { child } = await masterWithChild(account);
    const field = await addField('Account', {
      apiName: uniqueName('ChildTotal'),
      type: 'roll_up_summary',
      settings: {
        summarized_object_id: child.id,
        function: 'MAX',
        field_to_aggregate: 'Amount__c',
      },
    });
    expect(field.objectApiName).toBe('Account');
  });

  it('only on the master of the summarized object', async () => {
    const { child } = await masterWithChild();
    const other = await createObject();
    const res = await postField(other.apiName, {
      apiName: 'Wrong',
      type: 'roll_up_summary',
      labelJa: 'x',
      labelEn: 'x',
      settings: { summarized_object_id: child.id, function: 'COUNT' },
    });
    expect(res.status).toBe(400);
    expect(errorCodes(res.body)).toEqual([
      'settings.summarized_object_id:FIELD_ROLL_UP_NOT_MASTER',
    ]);
    // A lookup is not enough.
    const looked = await createObject();
    await addField(looked.apiName, {
      apiName: 'Other',
      type: 'lookup',
      settings: { related_object_id: other.id },
    });
    const viaLookup = await postField(other.apiName, {
      apiName: 'ViaLookup',
      type: 'roll_up_summary',
      labelJa: 'x',
      labelEn: 'x',
      settings: { summarized_object_id: looked.id, function: 'COUNT' },
    });
    expect(errorCodes(viaLookup.body)).toEqual([
      'settings.summarized_object_id:FIELD_ROLL_UP_NOT_MASTER',
    ]);
  });

  it('SUM/MIN/MAX need an existing numeric field of the child', async () => {
    const { parent, child } = await masterWithChild();
    const body = (fn: string, f: string) => ({
      apiName: 'Agg',
      type: 'roll_up_summary',
      labelJa: 'x',
      labelEn: 'x',
      settings: { summarized_object_id: child.id, function: fn, field_to_aggregate: f },
    });
    const text = await postField(parent.apiName, body('SUM', 'Note__c'));
    expect(errorCodes(text.body)).toEqual([
      'settings.field_to_aggregate:FIELD_ROLL_UP_FIELD_NOT_NUMERIC',
    ]);
    const missing = await postField(parent.apiName, body('MIN', 'Nope__c'));
    expect(errorCodes(missing.body)).toEqual([
      'settings.field_to_aggregate:FIELD_INVALID_REFERENCE',
    ]);
    const avg = await postField(parent.apiName, body('AVG', 'Amount__c'));
    expect(avg.status).toBe(400);
    const unknownChild = await postField(parent.apiName, {
      ...body('COUNT', 'x'),
      settings: { summarized_object_id: randomUUID(), function: 'COUNT' },
    });
    expect(errorCodes(unknownChild.body)).toEqual([
      'settings.summarized_object_id:FIELD_INVALID_REFERENCE',
    ]);
  });

  it('PATCH can change the function (checked again); not the summarized object', async () => {
    const { parent, child } = await masterWithChild();
    await addField(parent.apiName, {
      apiName: 'Agg',
      type: 'roll_up_summary',
      settings: { summarized_object_id: child.id, function: 'COUNT' },
    });
    const bad = await patchField(parent.apiName, 'Agg__c', {
      settings: { function: 'SUM', field_to_aggregate: 'Note__c' },
    });
    expect(errorCodes(bad.body)).toEqual([
      'settings.field_to_aggregate:FIELD_ROLL_UP_FIELD_NOT_NUMERIC',
    ]);
    const ok = await patchField(parent.apiName, 'Agg__c', {
      settings: { function: 'SUM', field_to_aggregate: 'Amount__c' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.config).toMatchObject({ function: 'SUM', field_to_aggregate: 'Amount__c' });
    const moved = await patchField(parent.apiName, 'Agg__c', {
      settings: { summarized_object_id: randomUUID() },
    });
    expect(errorCodes(moved.body)).toEqual(['settings.summarized_object_id:FIELD_NOT_EDITABLE']);
  });
});

describe('formula', () => {
  it('valid formula referencing fields of the object (any case) → 201', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('Price'));
    await addField(obj.apiName, number('Qty'));
    const f = await addField(obj.apiName, {
      apiName: 'Total',
      type: 'formula',
      settings: { return_type: 'currency', formula: 'price__c * QTY__C', decimal_places: 0 },
    });
    expect(f.config).toMatchObject({ return_type: 'currency', formula: 'price__c * QTY__C' });
  });

  it('Check Syntax error → 400 with the position and the engine message', async () => {
    const obj = await createObject();
    const res = await postField(obj.apiName, {
      apiName: 'Bad',
      type: 'formula',
      labelJa: 'x',
      labelEn: 'x',
      settings: { return_type: 'number', formula: 'IF(Name = "a", 1, 2' },
    });
    expect(res.status).toBe(400);
    expect(fieldErrors(res.body)).toEqual([
      {
        path: 'settings.formula',
        code: 'FIELD_FORMULA_SYNTAX',
        message: {
          ja: '3文字目: 「(」に対応する「)」がありません。',
          en: 'Character 3: "(" is not closed (missing ")").',
        },
      },
    ]);
    expect(res.body).toMatchObject({
      details: { formulaError: { code: 'FORMULA_UNCLOSED_PAREN', position: 2, length: 1 } },
    });
  });

  it('full-width characters → 400 FIELD_FORMULA_SYNTAX (FORMULA_FULLWIDTH_CHARACTER)', async () => {
    const obj = await createObject();
    const res = await postField(obj.apiName, {
      apiName: 'Wide',
      type: 'formula',
      labelJa: 'x',
      labelEn: 'x',
      settings: { return_type: 'text', formula: 'Name ＆ "様"' },
    });
    expect(errorCodes(res.body)).toEqual(['settings.formula:FIELD_FORMULA_SYNTAX']);
    expect(res.body).toMatchObject({
      details: {
        formulaError: {
          code: 'FORMULA_FULLWIDTH_CHARACTER',
          position: 5,
          message: { ja: '6文字目: 半角で入力してください（＆ → &）' },
        },
      },
    });
  });

  it('type errors and return type mismatch → 400 FIELD_FORMULA_TYPE', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('Qty'));
    const operand = await postField(obj.apiName, {
      apiName: 'T1',
      type: 'formula',
      labelJa: 'x',
      labelEn: 'x',
      settings: { return_type: 'number', formula: 'Name + Qty__c' },
    });
    expect(errorCodes(operand.body)).toEqual(['settings.formula:FIELD_FORMULA_TYPE']);
    expect(operand.body).toMatchObject({
      details: { formulaError: { code: 'FORMULA_OPERAND_TYPE', position: 5 } },
    });

    const mismatch = await postField(obj.apiName, {
      apiName: 'T2',
      type: 'formula',
      labelJa: 'x',
      labelEn: 'x',
      settings: { return_type: 'text', formula: 'Qty__c * 2' },
    });
    expect(errorCodes(mismatch.body)).toEqual(['settings.formula:FIELD_FORMULA_TYPE']);
    expect(fieldErrors(mismatch.body)[0]).toMatchObject({
      message: { en: 'The formula returns Number, but the return type is Text.' },
    });
  });

  it('unknown field reference → 400 FIELD_FORMULA_UNKNOWN_FIELD', async () => {
    const obj = await createObject();
    const res = await postField(obj.apiName, {
      apiName: 'Bad',
      type: 'formula',
      labelJa: 'x',
      labelEn: 'x',
      settings: { return_type: 'number', formula: 'Missing__c + 1' },
    });
    expect(errorCodes(res.body)).toEqual(['settings.formula:FIELD_FORMULA_UNKNOWN_FIELD']);
    expect(fieldErrors(res.body)[0]).toMatchObject({
      message: { en: 'Character 1: Unknown field Missing__c.' },
    });
  });

  it('a formula cannot refer to itself', async () => {
    const obj = await createObject();
    const res = await postField(obj.apiName, {
      apiName: 'Loop',
      type: 'formula',
      labelJa: 'x',
      labelEn: 'x',
      settings: { return_type: 'number', formula: 'Loop__c + 1' },
    });
    expect(errorCodes(res.body)).toEqual(['settings.formula:FIELD_FORMULA_CIRCULAR']);
  });

  it('PATCH re-runs Check Syntax, field references and the cycle check', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('X'));
    await addField(obj.apiName, {
      apiName: 'F1',
      type: 'formula',
      settings: { return_type: 'number', formula: 'X__c * 2' },
    });
    await addField(obj.apiName, {
      apiName: 'F2',
      type: 'formula',
      settings: { return_type: 'number', formula: 'F1__c + 1' },
    });

    const syntax = await patchField(obj.apiName, 'F1__c', { settings: { formula: 'X__c *(' } });
    expect(errorCodes(syntax.body)).toEqual(['settings.formula:FIELD_FORMULA_SYNTAX']);
    const unknown = await patchField(obj.apiName, 'F1__c', { settings: { formula: 'Y__c' } });
    expect(errorCodes(unknown.body)).toEqual(['settings.formula:FIELD_FORMULA_UNKNOWN_FIELD']);
    const cycle = await patchField(obj.apiName, 'F1__c', { settings: { formula: 'F2__c - 1' } });
    expect(errorCodes(cycle.body)).toEqual(['settings.formula:FIELD_FORMULA_CIRCULAR']);
    const self = await patchField(obj.apiName, 'F1__c', { settings: { formula: 'f1__c' } });
    expect(errorCodes(self.body)).toEqual(['settings.formula:FIELD_FORMULA_CIRCULAR']);

    const ok = await patchField(obj.apiName, 'F1__c', { settings: { formula: 'X__c * 3' } });
    expect(ok.status).toBe(200);
    expect(ok.body.config).toMatchObject({ formula: 'X__c * 3', return_type: 'number' });
  });
});

describe('picklist', () => {
  it('stores values with sort and first-as-default; labels default to the value', async () => {
    const obj = await createObject();
    const f = await addField(obj.apiName, {
      apiName: 'Rating',
      type: 'picklist',
      picklistValues: ['Warm', { apiName: 'Hot', labelJa: '高', labelEn: 'High' }, 'Cold'],
      settings: { sort_alphabetically: true, first_value_default: true, restricted: false },
    });
    expect(f.config).toMatchObject({ restricted: false, sort_alphabetically: true });
    expect(
      f.picklistValues.map((v) => [v.apiName, v.labelJa, v.labelEn, v.isDefault, v.isActive]),
    ).toEqual([
      ['Cold', 'Cold', 'Cold', true, true],
      ['Hot', '高', 'High', false, true],
      ['Warm', 'Warm', 'Warm', false, true],
    ]);
  });

  it('needs at least one value; values unique ignoring case', async () => {
    const obj = await createObject();
    const none = await postField(obj.apiName, {
      apiName: 'P',
      type: 'multi_picklist',
      labelJa: 'x',
      labelEn: 'x',
    });
    expect(errorCodes(none.body)).toEqual(['picklistValues:FIELD_REQUIRED']);
    const dup = await postField(obj.apiName, {
      apiName: 'P',
      type: 'picklist',
      labelJa: 'x',
      labelEn: 'x',
      picklistValues: ['A', ' a '],
    });
    expect(errorCodes(dup.body)).toEqual(['picklistValues.1.apiName:FIELD_DUPLICATE']);
  });

  it('PATCH: removed values become inactive; re-adding reactivates the same row', async () => {
    const obj = await createObject();
    const created = await addField(obj.apiName, {
      apiName: 'Stage',
      type: 'picklist',
      picklistValues: ['Open', 'Won', 'Lost'],
      settings: { first_value_default: true },
    });
    const won = created.picklistValues.find((v) => v.apiName === 'Won')!;

    const removed = await patchField(obj.apiName, 'Stage__c', { picklistValues: ['Open', 'Lost'] });
    expect(removed.status).toBe(200);
    expect(removed.body.picklistValues.find((v) => v.apiName === 'Won')).toMatchObject({
      id: won.id,
      isActive: false,
      isDefault: false,
    });

    const readded = await patchField(obj.apiName, 'Stage__c', {
      picklistValues: [' won ', { apiName: 'Open', labelJa: '未完了' }, 'Lost', 'Hold'],
    });
    expect(readded.status).toBe(200);
    const active = readded.body.picklistValues.filter((v) => v.isActive);
    expect(active.map((v) => [v.apiName, v.isDefault])).toEqual([
      ['Won', true],
      ['Open', false],
      ['Lost', false],
      ['Hold', false],
    ]);
    expect(active[0]!.id).toBe(won.id);
    expect(active[1]!.labelJa).toBe('未完了');
    expect(readded.body.picklistValues).toHaveLength(4);
  });

  it('PATCH settings re-applies sorting to the current values', async () => {
    const obj = await createObject();
    await addField(obj.apiName, {
      apiName: 'Size',
      type: 'picklist',
      picklistValues: ['M', 'L', 'S'],
    });
    const res = await patchField(obj.apiName, 'Size__c', {
      settings: { sort_alphabetically: true },
    });
    expect(res.body.picklistValues.map((v) => v.apiName)).toEqual(['L', 'M', 'S']);
  });

  it('picklist values on another type → 400', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('N'));
    const res = await patchField(obj.apiName, 'N__c', { picklistValues: ['A'] });
    expect(errorCodes(res.body)).toEqual(['picklistValues:FIELD_OPTION_NOT_ALLOWED']);
  });

  it('the database refuses duplicate (case-insensitive) or untrimmed value api names', async () => {
    const obj = await createObject();
    const f = await addField(obj.apiName, {
      apiName: 'Color',
      type: 'picklist',
      picklistValues: ['Red'],
    });
    const insert = (apiName: string) =>
      owner
        .insertInto('picklist_values')
        .values({
          tenant_id: A.tenantId,
          field_id: f.id,
          api_name: apiName,
          label_ja: 'x',
          label_en: 'x',
        })
        .execute();
    await expect(insert('RED')).rejects.toThrow(/picklist_values_api_name_ci/);
    await expect(insert(' Blue')).rejects.toThrow(/picklist_values_api_name_trimmed_check/);
  });
});

describe('auto number', () => {
  it('display format with {0…}; starting number ≥ 0', async () => {
    const obj = await createObject();
    const f = await addField(obj.apiName, {
      apiName: 'Ticket',
      type: 'auto_number',
      settings: { display_format: 'T-{YYYY}-{0000}', starting_number: 0 },
    });
    expect(f.config).toMatchObject({ display_format: 'T-{YYYY}-{0000}', starting_number: 0 });
    expect(f.fieldPermissions.every((p) => p.readOnly)).toBe(true);

    const noNumber = await postField(obj.apiName, {
      apiName: 'Bad',
      type: 'auto_number',
      labelJa: 'x',
      labelEn: 'x',
      settings: { display_format: 'T-{YYYY}' },
    });
    expect(errorCodes(noNumber.body)).toEqual([
      'settings.display_format:FIELD_INVALID_AUTO_NUMBER_FORMAT',
    ]);
    const negative = await postField(obj.apiName, {
      apiName: 'Bad',
      type: 'auto_number',
      labelJa: 'x',
      labelEn: 'x',
      settings: { display_format: 'T-{0}', starting_number: -1 },
    });
    expect(errorCodes(negative.body)).toEqual(['settings.starting_number:FIELD_INVALID']);
  });
});

describe('PATCH fields', () => {
  it('changes labels, help, description, required, default and track history', async () => {
    const obj = await createObject();
    await addField(obj.apiName, { apiName: 'Code', type: 'text', settings: { length: 20 } });
    const res = await patchField(obj.apiName, 'code__c', {
      labelJa: 'コード',
      labelEn: 'Code',
      helpText: 'ヘルプ',
      description: '説明',
      required: true,
      defaultValue: 'ABC',
      trackHistory: true,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      labelJa: 'コード',
      helpText: 'ヘルプ',
      description: '説明',
      required: true,
      defaultValue: 'ABC',
      trackHistory: true,
    });
  });

  it('type and api_name never change', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('N'));
    const res = await patchField(obj.apiName, 'N__c', { type: 'text', apiName: 'Other' });
    expect(res.status).toBe(400);
    expect(errorCodes(res.body)).toEqual(['type:FIELD_NOT_EDITABLE', 'apiName:FIELD_NOT_EDITABLE']);
    // Sending the current values is fine.
    expect(
      (await patchField(obj.apiName, 'N__c', { type: 'number', apiName: 'n__c' })).status,
    ).toBe(200);
  });

  it('length can grow and shrink within the type limits (no records yet)', async () => {
    const obj = await createObject();
    await addField(obj.apiName, { apiName: 'T', type: 'text', settings: { length: 50 } });
    expect((await patchField(obj.apiName, 'T__c', { settings: { length: 200 } })).body.length).toBe(
      200,
    );
    expect((await patchField(obj.apiName, 'T__c', { settings: { length: 10 } })).body.length).toBe(
      10,
    );
    const tooLong = await patchField(obj.apiName, 'T__c', { settings: { length: 256 } });
    expect(errorCodes(tooLong.body)).toEqual(['settings.length:FIELD_INVALID']);
  });

  it('the default value is checked against the merged settings', async () => {
    const obj = await createObject();
    await addField(obj.apiName, {
      apiName: 'T',
      type: 'text',
      settings: { length: 10 },
      defaultValue: 'abcdefgh',
    });
    const res = await patchField(obj.apiName, 'T__c', { settings: { length: 5 } });
    expect(errorCodes(res.body)).toEqual(['defaultValue:FIELD_INVALID']);
  });

  it('the lookup target cannot change', async () => {
    const obj = await createObject();
    await addField(obj.apiName, {
      apiName: 'Acc',
      type: 'lookup',
      settings: { related_object_id: A.objectIds.get('Account') },
    });
    const res = await patchField(obj.apiName, 'Acc__c', {
      settings: { related_object_id: obj.id },
    });
    expect(errorCodes(res.body)).toEqual(['settings.related_object_id:FIELD_NOT_EDITABLE']);
    const ok = await patchField(obj.apiName, 'Acc__c', { settings: { on_delete: 'restrict' } });
    expect(ok.body.config).toMatchObject({ on_delete: 'restrict' });
  });

  it('standard fields: labels/help/FLS/layout only', async () => {
    const ok = await patchField('Account', 'Phone', { labelJa: '代表電話', helpText: '代表' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ labelJa: '代表電話', helpText: '代表' });
    const res = await patchField('Account', 'Phone', { required: true, defaultValue: '03' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      code: 'FIELD_STANDARD_SETTING_NOT_EDITABLE',
      details: { settings: ['required', 'defaultValue'] },
    });
  });

  it('the record-name field cannot leave the layout', async () => {
    const obj = await createObject();
    const res = await patchField(obj.apiName, 'Name', { inLayout: false });
    expect(errorCodes(res.body)).toEqual(['inLayout:FIELD_REQUIRED_IN_LAYOUT']);
  });

  it('inLayout toggles the layout item; a required field must stay on it', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('N'));
    const off = await patchField(obj.apiName, 'N__c', { inLayout: false });
    expect(off.body.inLayout).toBe(false);
    let detail = (await call<ObjectDetail>(api, objectPath(obj.apiName), { token: adminA })).body;
    expect(detail.layout!.items.map((i) => i.fieldApiName)).toEqual(['Name', 'OwnerId']);

    const req = await patchField(obj.apiName, 'N__c', { required: true });
    expect(errorCodes(req.body)).toEqual(['required:FIELD_REQUIRED_IN_LAYOUT']);

    await patchField(obj.apiName, 'N__c', { inLayout: true, required: true });
    detail = (await call<ObjectDetail>(api, objectPath(obj.apiName), { token: adminA })).body;
    expect(detail.layout!.items.map((i) => i.fieldApiName)).toEqual(['Name', 'N__c', 'OwnerId']);
  });

  it('FLS changes only the profiles sent', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('N'));
    const res = await patchField(obj.apiName, 'N__c', {
      fieldPermissions: [
        { profileId: A.profileIds.get('standard_user'), visible: true, readOnly: true },
      ],
    });
    const flags = Object.fromEntries(
      res.body.fieldPermissions.map((p) => [p.profileApiName, [p.visible, p.readOnly]]),
    );
    expect(flags).toEqual({
      system_administrator: [true, false],
      standard_user: [true, true],
      read_only: [true, true],
    });
  });
});

describe('DELETE fields', () => {
  it('deletes a custom field with its values, FLS and layout item', async () => {
    const obj = await createObject();
    const f = await addField(obj.apiName, {
      apiName: 'P',
      type: 'picklist',
      picklistValues: ['A'],
    });
    const res = await deleteField(obj.apiName, 'p__C');
    expect(res.status).toBe(204);
    expect(await fieldRow(obj.id, 'P__c')).toBeUndefined();
    const left = await Promise.all([
      owner.selectFrom('picklist_values').select('id').where('field_id', '=', f.id).execute(),
      owner.selectFrom('field_permissions').select('id').where('field_id', '=', f.id).execute(),
      owner.selectFrom('page_layout_items').select('id').where('field_id', '=', f.id).execute(),
    ]);
    expect(left.map((rows) => rows.length)).toEqual([0, 0, 0]);
  });

  it('standard and record-name fields → 409 FIELD_STANDARD_PROTECTED', async () => {
    const obj = await createObject();
    for (const [o, f] of [
      ['Account', 'Phone'],
      [obj.apiName, 'Name'],
    ] as const) {
      const res = await deleteField(o, f);
      expect(res.status).toBe(409);
      expect((res.body as { code: string }).code).toBe('FIELD_STANDARD_PROTECTED');
    }
  });

  it('refused while a formula uses the field', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('X'));
    await addField(obj.apiName, {
      apiName: 'F',
      type: 'formula',
      settings: { return_type: 'number', formula: 'x__c + 1' },
    });
    const res = await deleteField(obj.apiName, 'X__c');
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'FIELD_IN_USE',
      details: { referencedBy: [{ fieldApiName: 'F__c', type: 'formula', reason: 'formula' }] },
    });
    expect((await deleteField(obj.apiName, 'F__c')).status).toBe(204);
    expect((await deleteField(obj.apiName, 'X__c')).status).toBe(204);
  });

  it('refused while a roll-up aggregates the field or needs the master-detail', async () => {
    const parent = await createObject();
    const child = await createObject();
    await addField(child.apiName, masterDetail('Parent', parent.id));
    await addField(child.apiName, number('Amount'));
    await addField(parent.apiName, {
      apiName: 'Total',
      type: 'roll_up_summary',
      settings: {
        summarized_object_id: child.id,
        function: 'SUM',
        field_to_aggregate: 'Amount__c',
      },
    });

    const amount = await deleteField(child.apiName, 'Amount__c');
    expect(amount.status).toBe(409);
    expect(amount.body).toMatchObject({
      details: {
        referencedBy: [
          { objectApiName: parent.apiName, fieldApiName: 'Total__c', reason: 'roll_up_field' },
        ],
      },
    });
    const relationship = await deleteField(child.apiName, 'Parent__c');
    expect(relationship.status).toBe(409);
    expect(relationship.body).toMatchObject({
      details: { referencedBy: [{ fieldApiName: 'Total__c', reason: 'roll_up_relationship' }] },
    });

    expect((await deleteField(parent.apiName, 'Total__c')).status).toBe(204);
    expect((await deleteField(child.apiName, 'Amount__c')).status).toBe(204);
    expect((await deleteField(child.apiName, 'Parent__c')).status).toBe(204);
  });

  it('a lookup field can be deleted, then its target object too', async () => {
    const target = await createObject();
    const obj = await createObject();
    await addField(obj.apiName, {
      apiName: 'T',
      type: 'lookup',
      settings: { related_object_id: target.id },
    });
    expect((await deleteField(obj.apiName, 'T__c')).status).toBe(204);
    expect(
      (await call(api, objectPath(target.apiName), { method: 'DELETE', token: adminA })).status,
    ).toBe(204);
  });
});

describe('PUT layout', () => {
  it('sets order and visibility (names ignore case)', async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('A'));
    await addField(obj.apiName, number('B'));
    await addField(obj.apiName, number('C'));
    const res = await putLayout(obj.apiName, ['c__c', 'Name', 'A__c']);
    expect(res.status).toBe(200);
    expect(res.body.items.map((i) => i.fieldApiName)).toEqual(['C__c', 'Name', 'A__c']);
    const detail = (await call<ObjectDetail>(api, objectPath(obj.apiName), { token: adminA })).body;
    expect(Object.fromEntries(detail.fields.map((f) => [f.apiName, f.inLayout]))).toEqual({
      Name: true,
      A__c: true,
      B__c: false,
      C__c: true,
      OwnerId: false,
      CreatedById: false,
      CreatedDate: false,
      LastModifiedById: false,
      LastModifiedDate: false,
    });
    // Show B again at the end.
    const again = await putLayout(obj.apiName, ['Name', 'A__c', 'C__c', 'B__c']);
    expect(again.body.items.map((i) => i.fieldApiName)).toEqual(['Name', 'A__c', 'C__c', 'B__c']);
  });

  it('required fields (record name, master-detail) must be listed', async () => {
    const master = await createObject();
    const obj = await createObject();
    await addField(obj.apiName, masterDetail('M', master.id));
    const res = await putLayout(obj.apiName, ['Name']);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ details: { missing: ['M__c'] } });
    expect(errorCodes(res.body)).toEqual(['fields:FIELD_REQUIRED_IN_LAYOUT']);
    const noName = await putLayout(obj.apiName, ['M__c']);
    expect(noName.body).toMatchObject({ details: { missing: ['Name'] } });
  });

  it('unknown or duplicate fields → 400', async () => {
    const obj = await createObject();
    const res = await putLayout(obj.apiName, ['Name', 'Nope__c', 'name']);
    expect(errorCodes(res.body)).toEqual([
      'fields.1:FIELD_INVALID_REFERENCE',
      'fields.2:FIELD_DUPLICATE',
    ]);
  });
});

describe('tenant isolation', () => {
  it("tenant B cannot read, change or delete tenant A's fields", async () => {
    const obj = await createObject();
    await addField(obj.apiName, number('N'));
    expect((await call(api, fieldPath(obj.apiName, 'N__c'), { token: adminB })).status).toBe(404);
    expect((await patchField(obj.apiName, 'N__c', { labelJa: 'x' }, adminB)).status).toBe(404);
    expect((await deleteField(obj.apiName, 'N__c', adminB)).status).toBe(404);
    expect((await putLayout(obj.apiName, ['Name'], adminB)).status).toBe(404);
    expect(
      (await postField(obj.apiName, { ...number('X'), labelJa: 'x', labelEn: 'x' }, adminB)).status,
    ).toBe(404);
    expect((await fieldRow(obj.id, 'N__c'))!.label_ja).toBe('項目');
  });

  it("tenant B's own Account fields are separate", async () => {
    const res = await call<FieldDetail>(api, fieldPath('Account', 'Phone'), { token: adminB });
    expect(res.status).toBe(200);
    expect(res.body.labelJa).toBe('電話');
  });
});
