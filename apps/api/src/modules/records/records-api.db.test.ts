/**
 * Records API (Milestone 4-B): CRUD, validation of every field type, display
 * values, decimal storage, sort / keyset paging / filters / search, object
 * permissions (403), field-level security (read and write, admins included),
 * encrypted text (masking, masked values refused, view_encrypted_data),
 * references, Deployment Status, inactive picklist values and tenant isolation.
 * Real Nest app + PostgreSQL. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type {
  FieldDetail,
  ObjectDetail,
  RecordDeleteResult,
  RecordDetail,
  RecordListResponse,
} from '@novacrm/shared';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../../common/password';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import { withTenant } from '../../database/tenant-context';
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
const uniqueName = () => `Ra_${run}_${++counter}`;
const recPath = (o: string, id?: string) =>
  `/records/${encodeURIComponent(o)}${id ? `/${id}` : ''}`;
const fieldPath = (o: string, f: string) =>
  `/metadata/objects/${encodeURIComponent(o)}/fields/${encodeURIComponent(f)}`;

type Errors = { path: string; code: string }[];

async function createObject(body: Record<string, unknown> = {}): Promise<ObjectDetail> {
  const res = await call<ObjectDetail>(api, '/metadata/objects', {
    method: 'POST',
    token: adminA,
    body: {
      apiName: uniqueName(),
      labelJa: 'テスト',
      labelEn: 'Test',
      pluralJa: 'テスト',
      pluralEn: 'Tests',
      deploymentStatus: 'deployed',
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

function post(o: string, data: Record<string, unknown>, token = adminA, extra = {}) {
  return call<RecordDetail>(api, recPath(o), { method: 'POST', token, body: { data, ...extra } });
}

function patch(o: string, id: string, data: Record<string, unknown>, token = adminA, extra = {}) {
  return call<RecordDetail>(api, recPath(o, id), {
    method: 'PATCH',
    token,
    body: { data, ...extra },
  });
}

function get(o: string, id: string, token = adminA, query = '') {
  return call<RecordDetail>(api, `${recPath(o, id)}${query}`, { token });
}

function list(o: string, query = '', token = adminA) {
  return call<RecordListResponse>(api, `${recPath(o)}${query}`, { token });
}

async function created(o: string, data: Record<string, unknown>, token = adminA) {
  const res = await post(o, data, token);
  if (res.status !== 201) throw new Error(`create record failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function storedData(id: string) {
  return owner
    .selectFrom('records')
    .select(['name', 'data', 'is_deleted'])
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
}

beforeAll(async () => {
  A = await createTenantFixture(owner, `recapi-${run}-a`);
  B = await createTenantFixture(owner, `recapi-${run}-b`);
  const passwordHash = await hashPassword(TEST_PASSWORD);
  await withTenant(owner, A.tenantId, (trx) =>
    trx
      .insertInto('users')
      .values({
        tenant_id: A.tenantId,
        email: `readonly@recapi-${run}-a.test`,
        last_name: 'readonly',
        profile_id: A.profileIds.get('read_only')!,
        password_hash: passwordHash,
      })
      .execute(),
  );
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  readOnlyA = await loginToken(api, `readonly@recapi-${run}-a.test`);
  adminB = await loginToken(api, B.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `recapi-${run}-%`).execute();
  await owner.destroy();
});

// ----------------------------------------------------------------------------------------

describe('CRUD on a standard object', () => {
  it('creates, reads, updates and soft-deletes an opportunity with display values', async () => {
    const account = await created('Account', { Name: '株式会社テスト', Industry: 'IT' });
    expect(account.fields.Industry).toEqual({ value: 'IT', display: '情報通信' });

    const res = await post('Opportunity', {
      Name: '基幹システム刷新',
      Account: account.id,
      StageName: 'proposal',
      Amount: 12_000_000,
      Probability: '10',
      CloseDate: '2027-03-31',
    });
    expect(res.status).toBe(201);
    const opp = res.body;
    expect(opp.name).toBe('基幹システム刷新');
    expect(opp.objectApiName).toBe('Opportunity');
    expect(opp.owner!.id).toBe(A.admin.id);
    expect(opp.fields.Amount).toEqual({ value: '12000000', display: '¥12,000,000' });
    expect(opp.fields.Probability).toEqual({ value: '10', display: '10%' });
    expect(opp.fields.StageName).toEqual({ value: 'Proposal', display: '提案' });
    expect(opp.fields.CloseDate).toEqual({ value: '2027-03-31', display: '2027/03/31' });
    expect(opp.fields.Account).toEqual({ value: account.id, display: '株式会社テスト' });
    expect(opp.fields.Name).toEqual({ value: '基幹システム刷新', display: '基幹システム刷新' });

    const en = await get('Opportunity', opp.id, adminA, '?locale=en');
    expect(en.body.fields.StageName?.display).toBe('Proposal');
    expect(en.body.fields.CloseDate?.display).toBe('03/31/2027');

    const updated = await patch('Opportunity', opp.id, { StageName: 'ClosedWon', Amount: null });
    expect(updated.status).toBe(200);
    expect(updated.body.fields.StageName?.display).toBe('成約');
    expect(updated.body.fields.Amount).toEqual({ value: null, display: null });
    expect((await storedData(opp.id)).data).not.toHaveProperty('Amount');
    expect(new Date(updated.body.updatedAt!) >= new Date(opp.updatedAt!)).toBe(true);

    const del = await call<RecordDeleteResult>(api, recPath('Opportunity', opp.id), {
      method: 'DELETE',
      token: adminA,
    });
    expect(del.status).toBe(200);
    expect(del.body).toMatchObject({
      id: opp.id,
      objectApiName: 'Opportunity',
      deletedCount: 1,
      cascade: [],
      cleared: [],
    });
    expect(del.body.message.ja).toContain('を削除しました');
    expect((await storedData(opp.id)).is_deleted).toBe(true);
    expect((await get('Opportunity', opp.id)).status).toBe(404);
    expect((await patch('Opportunity', opp.id, { Name: 'x' })).status).toBe(404);
    expect(
      (await call(api, recPath('Opportunity', opp.id), { method: 'DELETE', token: adminA })).status,
    ).toBe(404);
    const all = await list('Opportunity', '?limit=200');
    expect(all.body.records.map((r) => r.id)).not.toContain(opp.id);
  });

  it('answers 404 for unknown objects and malformed ids', async () => {
    expect((await list('Nope__c')).status).toBe(404);
    expect((await get('Account', 'not-a-uuid')).status).toBe(404);
    expect((await get('Account', randomUUID())).status).toBe(404);
  });

  it('refuses unknown body keys and an unknown or inactive owner', async () => {
    const res = await call(api, recPath('Account'), {
      method: 'POST',
      token: adminA,
      body: { data: { Name: 'x' }, extra: 1 },
    });
    expect(res.status).toBe(400);
    const owner1 = await post('Account', { Name: 'x' }, adminA, { ownerId: randomUUID() });
    expect(fieldErrors(owner1.body)).toEqual([
      expect.objectContaining({ path: 'ownerId', code: 'FIELD_INVALID_REFERENCE' }),
    ]);
    const ok = await post('Account', { Name: 'x' }, adminA, { ownerId: A.standard.id });
    expect(ok.body.owner!.id).toBe(A.standard.id);
  });
});

// ----------------------------------------------------------------------------------------

describe('field types', () => {
  let o: ObjectDetail;
  let accountId: string;

  beforeAll(async () => {
    o = await createObject();
    const fields: Record<string, unknown>[] = [
      { apiName: 'Txt', type: 'text', settings: { length: 10 }, defaultValue: 'hello' },
      { apiName: 'Req', type: 'text', required: true },
      { apiName: 'Area', type: 'text_area' },
      { apiName: 'Long', type: 'long_text_area', settings: { length: 50 } },
      { apiName: 'Rich', type: 'rich_text_area', settings: { length: 40 } },
      { apiName: 'Mail', type: 'email' },
      { apiName: 'Site', type: 'url' },
      { apiName: 'Tel', type: 'phone' },
      { apiName: 'Flag', type: 'checkbox', settings: { default_checked: true } },
      { apiName: 'Off', type: 'checkbox' },
      {
        apiName: 'Big',
        type: 'number',
        settings: { length: 18, decimal_places: 0, unique: true },
      },
      { apiName: 'Price', type: 'currency', settings: { length: 16, decimal_places: 2 } },
      { apiName: 'Rate', type: 'percent', settings: { length: 3, decimal_places: 1 } },
      { apiName: 'Day', type: 'date' },
      { apiName: 'At', type: 'datetime' },
      { apiName: 'Clock', type: 'time' },
      { apiName: 'Geo', type: 'geolocation', settings: { decimal_places: 4 } },
      {
        apiName: 'Pick',
        type: 'picklist',
        settings: { restricted: true },
        picklistValues: [
          { apiName: 'A', labelJa: 'エー', labelEn: 'Ay' },
          { apiName: 'B', labelJa: 'ビー', labelEn: 'Bee' },
          { apiName: 'C', labelJa: 'シー', labelEn: 'See' },
        ],
      },
      { apiName: 'Multi', type: 'multi_picklist', picklistValues: ['X', 'Y', 'Z'] },
      {
        apiName: 'Secret',
        type: 'encrypted_text',
        settings: { length: 20, mask_type: 'last_four', mask_char: '*' },
      },
      { apiName: 'Seq', type: 'auto_number', settings: { display_format: 'S-{000}' } },
      {
        apiName: 'Calc',
        type: 'formula',
        settings: { return_type: 'number', formula: 'Price__c * 2' },
      },
      {
        apiName: 'Acc',
        type: 'lookup',
        settings: { related_object_id: A.objectIds.get('Account') },
      },
    ];
    for (const f of fields) await addField(o.apiName, f);
    accountId = (await created('Account', { Name: '参照先' })).id;
  });

  it('stores and shows every type', async () => {
    const res = await post(o.apiName, {
      Name: 'すべての型',
      Req__c: 'r',
      Area__c: ' line1\nline2 ',
      Long__c: 'long text',
      Rich__c: '<p onclick="x()">太字<script>alert(1)</script><b>b</b></p>',
      Mail__c: 'taro@example.co.jp',
      Site__c: 'https://example.jp',
      Tel__c: '03-1234-5678',
      Big__c: '123456789012345678',
      Price__c: '9999999999999999.99',
      Rate__c: 12.5,
      Day__c: '2026-12-31',
      At__c: '2026-12-23T20:00:00Z',
      Clock__c: '23:30',
      Geo__c: { latitude: 35.681236, longitude: 139.767125 },
      Pick__c: 'b',
      Multi__c: ['Z', 'X'],
      Secret__c: '4111111111111111',
      Acc__c: accountId,
    });
    expect(res.status).toBe(201);
    const f = res.body.fields;
    expect(f.Txt__c).toEqual({ value: 'hello', display: 'hello' }); // default value
    expect(f.Area__c?.value).toBe(' line1\nline2 ');
    expect(f.Rich__c?.value).toBe('<p>太字<b>b</b></p>');
    expect(f.Flag__c).toEqual({ value: true, display: 'はい' }); // default checked
    expect(f.Off__c).toEqual({ value: false, display: 'いいえ' });
    expect(f.Big__c).toEqual({
      value: '123456789012345678',
      display: '123,456,789,012,345,678',
    });
    expect(f.Price__c).toEqual({
      value: '9999999999999999.99',
      display: '¥9,999,999,999,999,999.99',
    });
    expect(f.Rate__c).toEqual({ value: '12.5', display: '12.5%' });
    expect(f.Day__c).toEqual({ value: '2026-12-31', display: '2026/12/31' });
    // Date/time shown in Asia/Tokyo (20:00 UTC = 05:00 next day); stored in UTC.
    expect(f.At__c).toEqual({ value: '2026-12-23T20:00:00.000Z', display: '2026/12/24 05:00' });
    // Time: no time zone shift.
    expect(f.Clock__c).toEqual({ value: '23:30:00.000', display: '23:30' });
    expect(f.Geo__c).toEqual({
      value: { latitude: 35.6812, longitude: 139.7671 },
      display: '35.6812, 139.7671',
    });
    expect(f.Pick__c).toEqual({ value: 'B', display: 'ビー' });
    expect(f.Multi__c).toEqual({ value: ['X', 'Z'], display: 'X; Z' });
    expect(f.Secret__c).toEqual({ value: '4111111111111111', display: '4111111111111111' });
    expect(f.Seq__c?.value).toMatch(/^S-\d{3}$/);
    // Formula (M5-C): computed with JS numbers (~15 significant digits), so
    // 9999999999999999.99 * 2 is rounded; 18-digit precision is backlog (b).
    expect(f.Calc__c).toEqual({ value: '20000000000000000', display: '20,000,000,000,000,000.00' });
    expect(f.Acc__c).toEqual({ value: accountId, display: '参照先' });

    // Storage: decimals as strings, the secret encrypted.
    const stored = await storedData(res.body.id);
    expect(stored.data.Big__c).toBe('123456789012345678');
    expect(stored.data.Price__c).toBe('9999999999999999.99');
    expect(String(stored.data.Secret__c)).toMatch(/^enc:v1:/);
    expect(JSON.stringify(stored.data)).not.toContain('4111111111111111');
    const { rows } = await sql<{ t: string }>`
      select jsonb_typeof(data -> 'Big__c') as t from records where id = ${res.body.id}
    `.execute(owner);
    expect(rows[0]?.t).toBe('string');
  });

  it('returns per-field errors in ja and en', async () => {
    const res = await post(o.apiName, {
      Name: 'エラー',
      Txt__c: 'x'.repeat(11),
      Area__c: 'x'.repeat(256),
      Long__c: 'x'.repeat(51),
      Rich__c: `<p>${'x'.repeat(40)}</p>`, // 47 characters after sanitising
      Mail__c: 'not-an-email',
      Site__c: 'javascript:alert(1)',
      Tel__c: '1'.repeat(41),
      Flag__c: 'yes',
      Big__c: '1234567890123456789',
      Price__c: '1.234',
      Rate__c: 'abc',
      Day__c: '2027-02-30',
      At__c: '2026-12-23T09:00',
      Clock__c: '25:00',
      Geo__c: { latitude: 91, longitude: 0 },
      Pick__c: 'Nope',
      Multi__c: 'X',
      Acc__c: 'abc',
      Seq__c: 'S-999',
      Calc__c: 1,
      Unknown__c: 1,
    });
    expect(res.status).toBe(400);
    const byPath = Object.fromEntries(fieldErrors(res.body).map((e) => [e.path, e.code]));
    expect(byPath).toEqual({
      'data.Txt__c': 'FIELD_TOO_LONG',
      'data.Area__c': 'FIELD_TOO_LONG',
      'data.Long__c': 'FIELD_TOO_LONG',
      'data.Rich__c': 'FIELD_TOO_LONG',
      'data.Mail__c': 'FIELD_INVALID_EMAIL',
      'data.Site__c': 'FIELD_INVALID_URL',
      'data.Tel__c': 'FIELD_TOO_LONG',
      'data.Flag__c': 'FIELD_INVALID_TYPE',
      'data.Big__c': 'FIELD_TOO_MANY_DIGITS',
      'data.Price__c': 'FIELD_TOO_MANY_DECIMALS',
      'data.Rate__c': 'FIELD_INVALID_NUMBER',
      'data.Day__c': 'FIELD_INVALID_DATE',
      'data.At__c': 'FIELD_INVALID_DATETIME',
      'data.Clock__c': 'FIELD_INVALID_TIME',
      'data.Geo__c': 'FIELD_INVALID_GEOLOCATION',
      'data.Pick__c': 'FIELD_INVALID_PICKLIST',
      'data.Multi__c': 'FIELD_INVALID_TYPE',
      'data.Acc__c': 'FIELD_INVALID_REFERENCE',
      'data.Seq__c': 'FIELD_READ_ONLY',
      'data.Calc__c': 'FIELD_READ_ONLY',
      'data.Unknown__c': 'FIELD_UNKNOWN',
      'data.Req__c': 'FIELD_REQUIRED',
    });
    const fields = (
      res.body as unknown as {
        details: { fields: { path: string; message: { ja: string; en: string } }[] };
      }
    ).details.fields;
    expect(fields.find((e) => e.path === 'data.Txt__c')?.message).toEqual({
      ja: '10文字以内で入力してください。',
      en: 'Must be 10 characters or fewer.',
    });
    expect(fields.find((e) => e.path === 'data.Big__c')?.message.en).toBe(
      'Use at most 18 digits before the decimal point.',
    );
  });

  it('requires the record name and required fields, also on update', async () => {
    const missing = await post(o.apiName, {});
    expect(
      fieldErrors(missing.body)
        .map((e) => e.path)
        .sort(),
    ).toEqual(['data.Name', 'data.Req__c']);
    const rec = await created(o.apiName, { Name: 'n', Req__c: 'r' });
    const cleared = await patch(o.apiName, rec.id, { Req__c: '  ', Name: null });
    expect(
      fieldErrors(cleared.body)
        .map((e) => e.path)
        .sort(),
    ).toEqual(['data.Name', 'data.Req__c']);
  });

  it('refuses a duplicate value of a unique number (409)', async () => {
    await created(o.apiName, { Name: 'u1', Req__c: 'r', Big__c: '777' });
    const dup = await post(o.apiName, { Name: 'u2', Req__c: 'r', Big__c: '0777' });
    expect(dup.status).toBe(409);
    expect((dup.body as unknown as { code: string }).code).toBe('RECORD_DUPLICATE_VALUE');
  });

  it('checks lookups: same tenant, right object, not deleted', async () => {
    const contact = await created('Contact', { Name: '別オブジェクト' });
    const other = await call<RecordDetail>(api, recPath('Account'), {
      method: 'POST',
      token: adminB,
      body: { data: { Name: 'テナントB' } },
    });
    const gone = await created('Account', { Name: '削除済み' });
    await call(api, recPath('Account', gone.id), { method: 'DELETE', token: adminA });
    for (const id of [contact.id, other.body.id, gone.id, randomUUID()]) {
      const res = await post(o.apiName, { Name: 'l', Req__c: 'r', Acc__c: id });
      expect(fieldErrors(res.body)).toEqual([
        expect.objectContaining({ path: 'data.Acc__c', code: 'FIELD_INVALID_REFERENCE' }),
      ]);
    }
  });

  it('inactive picklist values: not for new values, kept and shown on existing records', async () => {
    const old = await created(o.apiName, { Name: 'old', Req__c: 'r', Pick__c: 'C' });
    const removed = await call(api, fieldPath(o.apiName, 'Pick__c'), {
      method: 'PATCH',
      token: adminA,
      body: { picklistValues: ['A', 'B'] },
    });
    expect(removed.status).toBe(200);

    const res = await post(o.apiName, { Name: 'new', Req__c: 'r', Pick__c: 'C' });
    expect(fieldErrors(res.body)).toEqual([
      expect.objectContaining({ path: 'data.Pick__c', code: 'FIELD_INACTIVE_PICKLIST' }),
    ]);
    expect((await get(o.apiName, old.id)).body.fields.Pick__c).toEqual({
      value: 'C',
      display: 'シー',
    });
    expect((await patch(o.apiName, old.id, { Txt__c: 'changed', Pick__c: 'C' })).status).toBe(200);
    const other = await created(o.apiName, { Name: 'other', Req__c: 'r', Pick__c: 'A' });
    expect(fieldErrors((await patch(o.apiName, other.id, { Pick__c: 'C' })).body)[0]?.code).toBe(
      'FIELD_INACTIVE_PICKLIST',
    );
  });
});

// ----------------------------------------------------------------------------------------

describe('encrypted text', () => {
  let o: ObjectDetail;
  let id: string;

  beforeAll(async () => {
    o = await createObject();
    await addField(o.apiName, {
      apiName: 'Card',
      type: 'encrypted_text',
      settings: { length: 20, mask_type: 'credit_card', mask_char: 'X' },
    });
    await addField(o.apiName, { apiName: 'Memo', type: 'text' });
    id = (await created(o.apiName, { Name: 'card', Card__c: '4111-1111-1111-1234' })).id;
  });

  it('shows the clear value to profiles with view_encrypted_data, a mask to others', async () => {
    expect((await get(o.apiName, id)).body.fields.Card__c?.value).toBe('4111-1111-1111-1234');
    expect((await get(o.apiName, id, standardA)).body.fields.Card__c).toEqual({
      value: 'XXXX-XXXX-XXXX-1234',
      display: 'XXXX-XXXX-XXXX-1234',
    });
    const page = await list(o.apiName, '', standardA);
    expect(page.body.records[0]?.fields.Card__c?.value).toBe('XXXX-XXXX-XXXX-1234');

    await owner
      .updateTable('profiles')
      .set({ view_encrypted_data: true })
      .where('id', '=', A.profileIds.get('standard_user')!)
      .execute();
    try {
      expect((await get(o.apiName, id, standardA)).body.fields.Card__c?.value).toBe(
        '4111-1111-1111-1234',
      );
    } finally {
      await owner
        .updateTable('profiles')
        .set({ view_encrypted_data: false })
        .where('id', '=', A.profileIds.get('standard_user')!)
        .execute();
    }
  });

  it('changes only when sent; a masked value is refused and the stored value kept', async () => {
    const before = (await storedData(id)).data.Card__c;

    const other = await patch(o.apiName, id, { Memo__c: 'memo' }, standardA);
    expect(other.status).toBe(200);
    expect((await storedData(id)).data.Card__c).toBe(before);

    const masked = await patch(o.apiName, id, { Card__c: 'XXXX-XXXX-XXXX-1234' }, standardA);
    expect(masked.status).toBe(400);
    expect(fieldErrors(masked.body)).toEqual([
      expect.objectContaining({ path: 'data.Card__c', code: 'FIELD_MASKED_VALUE' }),
    ]);
    const allMask = await patch(o.apiName, id, { Card__c: 'XXXXXXXX', Memo__c: 'x' }, standardA);
    expect(allMask.status).toBe(400);
    const after = await storedData(id);
    expect(after.data.Card__c).toBe(before);
    expect(after.data.Memo__c).toBe('memo');
    expect((await get(o.apiName, id)).body.fields.Card__c?.value).toBe('4111-1111-1111-1234');

    const changed = await patch(o.apiName, id, { Card__c: '5500-0000-0000-0004' }, standardA);
    expect(changed.body.fields.Card__c?.value).toBe('XXXX-XXXX-XXXX-0004');
    expect((await get(o.apiName, id)).body.fields.Card__c?.value).toBe('5500-0000-0000-0004');
  });

  it('is not sortable, searchable or filterable', async () => {
    expect(fieldErrors((await list(o.apiName, '?sort=Card__c')).body)[0]?.code).toBe(
      'FIELD_NOT_SORTABLE',
    );
    expect(fieldErrors((await list(o.apiName, '?f.Card__c.eq=1')).body)[0]?.code).toBe(
      'FIELD_NOT_FILTERABLE',
    );
    expect((await list(o.apiName, '?q=0004')).body.records).toHaveLength(0);
  });

  it('refuses to shrink the length below a decrypted value', async () => {
    const shrink = await call(api, fieldPath(o.apiName, 'Card__c'), {
      method: 'PATCH',
      token: adminA,
      body: { settings: { length: 10 } },
    });
    expect(shrink.status).toBe(409);
    expect((shrink.body as { code: string }).code).toBe('FIELD_LENGTH_BELOW_DATA');
    const ok = await call(api, fieldPath(o.apiName, 'Card__c'), {
      method: 'PATCH',
      token: adminA,
      body: { settings: { length: 19 } },
    });
    expect(ok.status).toBe(200);
  });
});

// ----------------------------------------------------------------------------------------

describe('permissions and field-level security', () => {
  let o: ObjectDetail;
  let id: string;

  beforeAll(async () => {
    o = await createObject();
    const standard = A.profileIds.get('standard_user')!;
    const admin = A.profileIds.get('system_administrator')!;
    await addField(o.apiName, {
      apiName: 'Hidden',
      type: 'text',
      fieldPermissions: [{ profileId: standard, visible: false, readOnly: false }],
    });
    await addField(o.apiName, {
      apiName: 'Locked',
      type: 'text',
      fieldPermissions: [{ profileId: standard, visible: true, readOnly: true }],
    });
    await addField(o.apiName, {
      apiName: 'NoAdmin',
      type: 'text',
      fieldPermissions: [{ profileId: admin, visible: false, readOnly: false }],
    });
    id = (await created(o.apiName, { Name: 'fls', Hidden__c: 'h', Locked__c: 'l' })).id;
  });

  it('object permissions: 403 for actions the profile lacks', async () => {
    expect((await list(o.apiName, '', readOnlyA)).status).toBe(200);
    expect((await get(o.apiName, id, readOnlyA)).status).toBe(200);
    expect((await post(o.apiName, { Name: 'x' }, readOnlyA)).status).toBe(403);
    expect((await patch(o.apiName, id, { Name: 'x' }, readOnlyA)).status).toBe(403);
    const del = (token: string) => call(api, recPath(o.apiName, id), { method: 'DELETE', token });
    expect((await del(readOnlyA)).status).toBe(403);
    expect((await del(standardA)).status).toBe(403); // Standard User: no delete
    expect((await post(o.apiName, { Name: 'by standard' }, standardA)).status).toBe(201);

    await owner
      .updateTable('object_permissions')
      .set({ can_read: false, can_create: false, can_edit: false })
      .where('profile_id', '=', A.profileIds.get('standard_user')!)
      .where('object_id', '=', o.id)
      .execute();
    expect((await list(o.apiName, '', standardA)).status).toBe(403);
    expect((await get(o.apiName, id, standardA)).status).toBe(403);
    await owner
      .updateTable('object_permissions')
      .set({ can_read: true, can_create: true, can_edit: true })
      .where('profile_id', '=', A.profileIds.get('standard_user')!)
      .where('object_id', '=', o.id)
      .execute();
  });

  it('hidden fields are left out of reads and unknown on writes', async () => {
    const rec = await get(o.apiName, id, standardA);
    expect(rec.body.fields).not.toHaveProperty('Hidden__c');
    expect(rec.body.fields.Locked__c?.value).toBe('l');
    const page = await list(o.apiName, '', standardA);
    expect(page.body.records.every((r) => !('Hidden__c' in r.fields))).toBe(true);

    const write = await patch(o.apiName, id, { Hidden__c: 'x' }, standardA);
    expect(fieldErrors(write.body)).toEqual([
      expect.objectContaining({ path: 'data.Hidden__c', code: 'FIELD_UNKNOWN' }),
    ]);
    expect(fieldErrors((await list(o.apiName, '?sort=Hidden__c', standardA)).body)[0]?.code).toBe(
      'FIELD_UNKNOWN',
    );
    expect(fieldErrors((await list(o.apiName, '?f.Hidden__c.eq=h', standardA)).body)[0]?.code).toBe(
      'FIELD_UNKNOWN',
    );
    // Search does not look into hidden fields.
    expect((await list(o.apiName, '?q=h', standardA)).body.records.map((r) => r.id)).not.toContain(
      id,
    );
    // The hidden value survives an update by that user.
    await patch(o.apiName, id, { Name: 'renamed' }, standardA);
    expect((await storedData(id)).data.Hidden__c).toBe('h');
  });

  it('read-only fields cannot be written', async () => {
    const res = await patch(o.apiName, id, { Locked__c: 'x' }, standardA);
    expect(res.status).toBe(400);
    expect(fieldErrors(res.body)).toEqual([
      expect.objectContaining({ path: 'data.Locked__c', code: 'FIELD_READ_ONLY' }),
    ]);
    expect((await post(o.apiName, { Name: 'n', Locked__c: 'x' }, standardA)).status).toBe(400);
    expect((await patch(o.apiName, id, { Locked__c: 'admin' })).status).toBe(200);
  });

  it('applies to admins too, while Setup still lists every field', async () => {
    const rec = await get(o.apiName, id);
    expect(rec.body.fields).not.toHaveProperty('NoAdmin__c');
    expect(fieldErrors((await patch(o.apiName, id, { NoAdmin__c: 'x' })).body)[0]?.code).toBe(
      'FIELD_UNKNOWN',
    );
    const setup = await call<ObjectDetail>(api, `/metadata/objects/${o.apiName}`, {
      token: adminA,
    });
    expect(setup.body.fields.map((f) => f.apiName)).toContain('NoAdmin__c');
  });
});

// ----------------------------------------------------------------------------------------

describe('deployment status and tenant isolation', () => {
  it('objects in development are admin-only (404 for others)', async () => {
    const dev = await createObject({ deploymentStatus: 'in_development' });
    const rec = await created(dev.apiName, { Name: 'dev' });
    expect((await list(dev.apiName, '', standardA)).status).toBe(404);
    expect((await get(dev.apiName, rec.id, standardA)).status).toBe(404);
    expect((await post(dev.apiName, { Name: 'x' }, standardA)).status).toBe(404);
    expect((await list(dev.apiName)).status).toBe(200);

    // A lookup to it: not readable for the standard user.
    const o = await createObject();
    await addField(o.apiName, {
      apiName: 'DevRef',
      type: 'lookup',
      settings: { related_object_id: dev.id },
    });
    const ref = await created(o.apiName, { Name: 'ref', DevRef__c: rec.id });
    expect(ref.fields.DevRef__c?.display).toBe('dev');
    expect((await get(o.apiName, ref.id, standardA)).body.fields.DevRef__c).toEqual({
      value: rec.id,
      display: null,
    });
    expect(
      fieldErrors((await post(o.apiName, { Name: 'x', DevRef__c: rec.id }, standardA)).body)[0]
        ?.code,
    ).toBe('FIELD_INVALID_REFERENCE');
  });

  it("tenant B cannot read, change or delete tenant A's records", async () => {
    const rec = await created('Account', { Name: `A only ${run}` });
    expect((await get('Account', rec.id, adminB)).status).toBe(404);
    expect((await patch('Account', rec.id, { Name: 'x' }, adminB)).status).toBe(404);
    expect(
      (await call(api, recPath('Account', rec.id), { method: 'DELETE', token: adminB })).status,
    ).toBe(404);
    const page = await list('Account', `?q=${encodeURIComponent(`A only ${run}`)}`, adminB);
    expect(page.body.records).toHaveLength(0);
    expect((await get('Account', rec.id)).body.name).toBe(`A only ${run}`);
  });
});

// ----------------------------------------------------------------------------------------

describe('list: sort, keyset paging, filters and search', () => {
  let o: ObjectDetail;
  interface Row {
    id: string;
    Num__c: string | null;
    Day__c: string | null;
    At__c: string | null;
    Flag__c: boolean;
    Word__c: string | null;
    Pick__c: string | null;
    Clock__c: string | null;
  }
  const rows: Row[] = [];

  beforeAll(async () => {
    o = await createObject();
    await addField(o.apiName, {
      apiName: 'Num',
      type: 'number',
      settings: { length: 16, decimal_places: 2 },
    });
    await addField(o.apiName, { apiName: 'Day', type: 'date' });
    await addField(o.apiName, { apiName: 'At', type: 'datetime' });
    await addField(o.apiName, { apiName: 'Flag', type: 'checkbox' });
    await addField(o.apiName, { apiName: 'Word', type: 'text' });
    await addField(o.apiName, { apiName: 'Clock', type: 'time' });
    await addField(o.apiName, {
      apiName: 'Pick',
      type: 'picklist',
      picklistValues: ['Low', 'Mid', 'High'],
    });
    const samples: Omit<Row, 'id'>[] = [
      {
        Num__c: '10',
        Day__c: '2027-01-02',
        At__c: '2026-01-01T00:00:00.000Z',
        Flag__c: true,
        Word__c: 'delta',
        Pick__c: 'High',
        Clock__c: '09:00:00.000',
      },
      {
        Num__c: '9',
        Day__c: null,
        At__c: null,
        Flag__c: false,
        Word__c: 'alpha',
        Pick__c: 'Low',
        Clock__c: null,
      },
      {
        Num__c: null,
        Day__c: '2026-12-31',
        At__c: '2026-06-01T12:00:00.000Z',
        Flag__c: true,
        Word__c: null,
        Pick__c: null,
        Clock__c: '23:00:00.000',
      },
      {
        Num__c: '123456789012345.5',
        Day__c: '2027-01-02',
        At__c: '2025-12-31T23:59:59.000Z',
        Flag__c: false,
        Word__c: 'charlie',
        Pick__c: 'Mid',
        Clock__c: '00:30:00.000',
      },
      {
        Num__c: '-5',
        Day__c: null,
        At__c: '2026-01-01T00:00:00.000Z',
        Flag__c: true,
        Word__c: 'bravo',
        Pick__c: 'High',
        Clock__c: '09:00:00.000',
      },
      {
        Num__c: '10',
        Day__c: '2020-05-05',
        At__c: null,
        Flag__c: false,
        Word__c: 'alpha',
        Pick__c: null,
        Clock__c: null,
      },
      {
        Num__c: null,
        Day__c: null,
        At__c: null,
        Flag__c: false,
        Word__c: null,
        Pick__c: 'Low',
        Clock__c: null,
      },
    ];
    for (const [i, s] of samples.entries()) {
      const data: Record<string, unknown> = { Name: `row ${i}` };
      for (const [k, v] of Object.entries(s)) if (v !== null) data[k] = v;
      rows.push({ id: (await created(o.apiName, data)).id, ...s });
    }
  });

  const PICK_ORDER = ['Low', 'Mid', 'High'];
  function compare(key: keyof Row, a: Row, b: Row): number {
    const x = a[key];
    const y = b[key];
    if (key === 'Num__c') return Number(x) - Number(y);
    if (key === 'At__c') return Date.parse(x as string) - Date.parse(y as string);
    if (key === 'Flag__c') return Number(x) - Number(y);
    if (key === 'Pick__c') return PICK_ORDER.indexOf(x as string) - PICK_ORDER.indexOf(y as string);
    return String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0;
  }
  function expected(key: keyof Row, dir: 'asc' | 'desc'): string[] {
    const sign = dir === 'asc' ? 1 : -1;
    return [...rows]
      .sort((a, b) => {
        const an = a[key] === null;
        const bn = b[key] === null;
        if (an !== bn) return an ? 1 : -1; // blanks last in both directions
        const c = an ? 0 : compare(key, a, b) * sign;
        return c !== 0 ? c : (a.id < b.id ? -1 : 1) * sign;
      })
      .map((r) => r.id);
  }
  async function pages(query: string, limit: number): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 20; i++) {
      const res: { status: number; body: RecordListResponse } = await list(
        o.apiName,
        `?${query}&limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(res.status).toBe(200);
      ids.push(...res.body.records.map((r) => r.id));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    return ids;
  }

  it.each(['Num__c', 'Day__c', 'At__c', 'Flag__c', 'Word__c', 'Pick__c', 'Clock__c'] as const)(
    'sorts by %s with blanks last and pages through every row once',
    async (key) => {
      for (const dir of ['asc', 'desc'] as const) {
        const want = expected(key, dir);
        for (const limit of [1, 2, 3, 50]) {
          expect(await pages(`sort=${key}&dir=${dir}`, limit)).toEqual(want);
        }
      }
    },
  );

  it('sorts numbers numerically, not as text', async () => {
    const res = await list(o.apiName, '?sort=Num__c&dir=asc');
    const nums = res.body.records.map((r) => r.fields.Num__c?.value).filter((v) => v !== null);
    expect(nums).toEqual(['-5', '9', '10', '10', '123456789012345.5']);
  });

  it('defaults to newest first and pages by createdAt', async () => {
    const ids = await pages('x=1', 3);
    expect(ids).toHaveLength(rows.length);
    expect(new Set(ids).size).toBe(rows.length);
  });

  it('filters: equals, contains and ranges (numeric, date, datetime, time, checkbox, picklist)', async () => {
    const ids = async (query: string) => {
      const res = await list(o.apiName, `?${query}&limit=200`);
      expect(res.status).toBe(200);
      return res.body.records.map((r) => r.id).sort();
    };
    const pick = (fn: (r: Row) => boolean) =>
      rows
        .filter(fn)
        .map((r) => r.id)
        .sort();
    expect(await ids('f.Num__c.gte=9.5&f.Num__c.lte=11')).toEqual(pick((r) => r.Num__c === '10'));
    expect(await ids('f.Num__c.gte=100000000000000')).toEqual(
      pick((r) => r.Num__c === '123456789012345.5'),
    );
    expect(await ids('f.Day__c.gte=2026-12-31&f.Day__c.lte=2027-01-02')).toEqual(
      pick((r) => r.Day__c !== null && r.Day__c >= '2026-12-31'),
    );
    expect(await ids('f.At__c.lte=2026-01-01T09:00:00%2B09:00')).toEqual(
      pick((r) => r.At__c !== null && r.At__c <= '2026-01-01T00:00:00.000Z'),
    );
    expect(await ids('f.Clock__c.eq=09:00')).toEqual(pick((r) => r.Clock__c === '09:00:00.000'));
    expect(await ids('f.Flag__c.eq=true')).toEqual(pick((r) => r.Flag__c));
    expect(await ids('f.Pick__c.eq=high')).toEqual(pick((r) => r.Pick__c === 'High'));
    expect(await ids('f.Word__c.eq=ALPHA')).toEqual(pick((r) => r.Word__c === 'alpha'));
    expect(await ids('f.Word__c.contains=ar')).toEqual(pick((r) => r.Word__c === 'charlie'));
    expect(await ids('f.Word__c.contains=a&f.Word__c.contains=v')).toEqual(
      pick((r) => r.Word__c === 'bravo'),
    );
  });

  it('search escapes LIKE wildcards', async () => {
    const pct = await created(o.apiName, { Name: '100% 完了_済み' });
    const plain = await created(o.apiName, { Name: '100 完了' });
    const hit = async (q: string) =>
      (await list(o.apiName, `?q=${encodeURIComponent(q)}&limit=200`)).body.records.map(
        (r) => r.id,
      );
    expect(await hit('100%')).toEqual([pct.id]);
    expect(await hit('了_済')).toEqual([pct.id]);
    expect(await hit('100')).toEqual(expect.arrayContaining([pct.id, plain.id]));
    expect(await hit('ALPH')).toHaveLength(2); // text fields, case-insensitive
    await call(api, recPath(o.apiName, pct.id), { method: 'DELETE', token: adminA });
    await call(api, recPath(o.apiName, plain.id), { method: 'DELETE', token: adminA });
  });

  it('refuses bad list parameters with 400', async () => {
    const codes = async (query: string) =>
      fieldErrors((await list(o.apiName, `?${query}`)).body).map((e: Errors[number]) => [
        e.path,
        e.code,
      ]);
    expect(await codes('limit=0')).toEqual([['limit', 'FIELD_INVALID']]);
    expect(await codes('limit=201')).toEqual([['limit', 'FIELD_INVALID']]);
    expect(await codes('dir=up')).toEqual([['dir', 'FIELD_INVALID']]);
    expect(await codes('sort=Nope__c')).toEqual([['sort', 'FIELD_UNKNOWN']]);
    expect(await codes('f.Num__c.contains=1')).toEqual([
      ['f.Num__c.contains', 'FIELD_NOT_FILTERABLE'],
    ]);
    expect(await codes('f.Num__c.gte=abc')).toEqual([['f.Num__c.gte', 'FIELD_INVALID']]);
    expect(await codes('f.Day__c.eq=2027-13-01')).toEqual([['f.Day__c.eq', 'FIELD_INVALID']]);
    expect(await codes('cursor=garbage')).toEqual([['cursor', 'FIELD_INVALID_CURSOR']]);
    // A cursor made for another sort, or with a value that is not a number.
    const first = await list(o.apiName, '?sort=Num__c&limit=1');
    expect(await codes(`sort=Day__c&limit=1&cursor=${first.body.nextCursor}`)).toEqual([
      ['cursor', 'FIELD_INVALID_CURSOR'],
    ]);
    const forged = Buffer.from(
      JSON.stringify({ s: 'Num__c', d: 'asc', v: '1; drop table records', id: randomUUID() }),
    ).toString('base64url');
    expect(await codes(`sort=Num__c&cursor=${forged}`)).toEqual([
      ['cursor', 'FIELD_INVALID_CURSOR'],
    ]);
  });
});
