/**
 * Kanban board and CSV export (Milestone 6-E): real Nest app + PostgreSQL.
 * Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import {
  type ApiErrorBody,
  type KanbanResponse,
  LIST_VIEW_LIMITS,
  type ListView,
  type RecordDetail,
  type RecordHistoryResponse,
} from '@novacrm/shared';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
let adminB: string;
let counter = 0;

async function send<T>(method: string, path: string, body: unknown = {}, token = adminA) {
  const res = await call<T>(api, path, { method, token, body });
  if (res.status >= 300) throw new Error(`${path}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

async function createObject(
  body: Record<string, unknown> = {},
): Promise<{ id: string; o: string }> {
  const created = await send<{ id: string; apiName: string }>('POST', '/metadata/objects', {
    apiName: `Bd_${run}_${++counter}`,
    labelJa: '案件',
    labelEn: 'Deal',
    pluralJa: '案件',
    pluralEn: 'Deals',
    deploymentStatus: 'deployed',
    trackFieldHistory: true,
    ...body,
  });
  return { id: created.id, o: created.apiName };
}
const addField = (o: string, body: Record<string, unknown>) =>
  send('POST', `/metadata/objects/${o}/fields`, { labelJa: '項目', labelEn: 'Field', ...body });
const addRecord = (o: string, data: Record<string, unknown>) =>
  send<RecordDetail>('POST', `/records/${o}`, { data });
const board = (o: string, query = '', token = adminA) =>
  call<KanbanResponse>(api, `/records/${o}/kanban?locale=ja${query}`, { token });
const shape = ({ columns }: KanbanResponse) =>
  columns.map((c) => [c.value, c.count, c.sum, c.records.map((r) => r.name)]);

async function exportCsv(o: string, query = '', token = adminA) {
  const res = await fetch(`${api.baseUrl}/records/${o}/export?locale=ja${query}`, {
    headers: { cookie: `novacrm_sid=${token}` },
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, bytes, text: bytes.toString('utf8') };
}

/** Records written directly (fast): `n` rows named R1… */
const bulk = (objectId: string, n: number, data: Record<string, unknown>) =>
  withTenant(owner, A.tenantId, (trx) =>
    sql`
      insert into records (tenant_id, object_id, name, owner_id, data, created_by, updated_by)
      select ${A.tenantId}::uuid, ${objectId}::uuid, 'R' || i, ${A.admin.id}::uuid,
             ${JSON.stringify(data)}::jsonb, ${A.admin.id}::uuid, ${A.admin.id}::uuid
      from generate_series(1, ${n}::int) i
    `.execute(trx),
  );

beforeAll(async () => {
  A = await createTenantFixture(owner, `boards-${run}-a`);
  B = await createTenantFixture(owner, `boards-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `boards-${run}-%`).execute();
  await owner.destroy();
});

describe('Kanban board', () => {
  it('Opportunity: Stage and Amount by default, every stage a column', async () => {
    const res = await board('Opportunity');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ groupBy: 'StageName', sumField: 'Amount' });
    expect(res.body.columns.length).toBeGreaterThanOrEqual(6);
    expect(res.body.columns.every((c) => c.count === 0 && c.sum === '0')).toBe(true);
  });

  it('counts and sums every record of a column; follows the view, search and order', async () => {
    const { o } = await createObject();
    await addField(o, {
      apiName: 'St__c',
      type: 'picklist',
      picklistValues: ['New', 'Won', 'Old'],
      trackHistory: true,
    });
    await addField(o, { apiName: 'Amt__c', type: 'currency' });
    for (const [Name, St__c, Amt__c] of [
      ['a', 'New', '9999999999999999'],
      ['b', 'New', '2'],
      ['c', 'Won', '-5'],
      ['d', 'Old', null],
      ['e', null, '7'],
    ]) {
      await addRecord(o, { Name, St__c, Amt__c });
    }
    const sorted = '&sort=Name&dir=asc';
    const all = await board(o, sorted);
    expect(shape(all.body)).toEqual([
      ['New', 2, '10000000000000001', ['a', 'b']],
      ['Won', 1, '-5', ['c']],
      ['Old', 1, '0', ['d']],
      ['', 1, '7', ['e']],
    ]);
    expect(all.body.totalCount).toBe(5);
    expect(all.body.columns[0]!.sumDisplay).toBe('¥10,000,000,000,000,001');

    const view = await send<ListView>('POST', `/records/${o}/list-views`, {
      name: '大',
      columns: ['Name'],
      conditions: [{ field: 'Amt__c', operator: 'gt', values: ['0'] }],
      sort: { field: 'Name', dir: 'desc' },
      kanban: { groupBy: 'St__c', sumField: null },
    });
    expect(shape((await board(o, `&view=${view.id}`)).body)).toEqual([
      ['New', 2, '10000000000000001', ['b', 'a']],
      ['Won', 0, '0', []],
      ['Old', 0, '0', []],
      ['', 1, '7', ['e']],
    ]);
    expect(shape((await board(o, '&q=c')).body)[1]).toEqual(['Won', 1, '-5', ['c']]);

    // Moving a card is an ordinary update: validated, with history.
    const card = all.body.columns[1]!.records[0]!;
    await send('PATCH', `/records/${o}/${card.id}`, { data: { St__c: 'New' } });
    const history = await send<RecordHistoryResponse>('GET', `/records/${o}/${card.id}/history`);
    expect(JSON.stringify(history)).toContain('Won');
    const refused = await call(api, `/records/${o}/${card.id}`, {
      method: 'PATCH',
      token: adminA,
      body: { data: { St__c: 'Nope' } },
    });
    expect(fieldErrors(refused.body)).toMatchObject([{ code: 'FIELD_INVALID_PICKLIST' }]);
  });

  it('pages each column on its own', async () => {
    const { id, o } = await createObject();
    await addField(o, { apiName: 'St__c', type: 'picklist', picklistValues: ['X', 'Y'] });
    await bulk(id, LIST_VIEW_LIMITS.kanbanPageSize + 3, { St__c: 'X' });
    await bulk(id, 2, { St__c: 'Y' });
    const [x, y] = (await board(o)).body.columns;
    expect([x!.count, x!.records.length, x!.nextCursor === null]).toEqual([53, 50, false]);
    expect([y!.count, y!.records.length, y!.nextCursor]).toEqual([2, 2, null]);
    const more = (await board(o, `&column=X&cursor=${x!.nextCursor}`)).body.columns;
    expect(more.map((c) => [c.value, c.count, c.records.length, c.nextCursor])).toEqual([
      ['X', 53, 3, null],
    ]);
    const ids = [...x!.records, ...more[0]!.records].map((r) => r.id);
    expect(new Set(ids).size).toBe(53);
  });

  it('refuses fields that do not fit, and hidden ones; needs read access', async () => {
    expect(fieldErrors((await board('Opportunity', '&groupBy=Name')).body)).toMatchObject([
      { path: 'groupBy' },
    ]);
    expect(fieldErrors((await board('Opportunity', '&sumField=Probability')).body)).toMatchObject([
      { path: 'sumField' },
    ]);
    const { o } = await createObject({ deploymentStatus: 'in_development' });
    expect((await board(o)).status).toBe(400); // no picklist field
    expect((await board(o, '', standardA)).status).toBe(404);
    expect((await board(o, '', adminB)).status).toBe(404);
  });
});

describe('CSV export', () => {
  it('Japanese with BOM, the columns and order of the view, no formulas', async () => {
    const { o } = await createObject({ recordNameLabelJa: '案件名' });
    await addField(o, { apiName: 'Amt__c', type: 'currency', labelJa: '金額' });
    await addField(o, { apiName: 'Tel__c', type: 'phone', labelJa: '電話' });
    await addField(o, { apiName: 'Memo__c', type: 'text', labelJa: '=メモ' });
    await addField(o, { apiName: 'Day__c', type: 'date', labelJa: '日付' });
    await addField(o, { apiName: 'Secret__c', type: 'text', labelJa: '列にない' });
    await addField(o, {
      apiName: 'Neg__c',
      type: 'formula',
      labelJa: '逆',
      settings: { formula: '0 - Amt__c', return_type: 'number', decimal_places: 0 },
    });
    await addRecord(o, {
      Name: '㈱さくら, "本社"',
      Amt__c: '-1200',
      Tel__c: '+81-3-1234-5678',
      Memo__c: '=1+1',
      Day__c: '2026-12-28',
      Secret__c: 'hidden',
    });
    await addRecord(o, { Name: '髙島屋𠮷', Amt__c: '5', Tel__c: '03-1', Memo__c: '-5' });
    const view = await send<ListView>('POST', `/records/${o}/list-views`, {
      name: '営業/一覧',
      columns: ['Name', 'Neg__c', 'Amt__c', 'Tel__c', 'Memo__c', 'Day__c'],
      sort: { field: 'Amt__c', dir: 'desc' },
    });
    const file = await exportCsv(o, `&view=${view.id}`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(decodeURIComponent(file.headers.get('content-disposition')!)).toMatch(
      /filename\*=UTF-8''案件_営業_一覧_\d{8}\.csv$/,
    );
    expect([...file.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(file.text.slice(1).split('\r\n')).toEqual([
      expect.stringMatching(/,逆,金額,電話,'=メモ,日付$/) as string,
      "髙島屋𠮷,-5,5,03-1,'-5,",
      `"㈱さくら, ""本社""",1200,-1200,+81-3-1234-5678,'=1+1,2026/12/28`,
      '',
    ]);
    expect(file.text).not.toContain('hidden');
    expect((await exportCsv(o, '&q=髙島屋')).text.trim().split('\r\n')).toHaveLength(2);
  });

  it('needs the profile permission 「データのエクスポート」', async () => {
    const standard = A.profileIds.get('standard_user')!;
    const allow = (exportData: boolean) =>
      send<{ profile: { exportData: boolean } }>(
        'PUT',
        `/profiles/${standard}/object-permissions`,
        {
          permissions: [],
          exportData,
        },
      );
    expect((await exportCsv('Account', '', standardA)).status).toBe(200);
    expect((await allow(false)).profile.exportData).toBe(false);
    expect((await exportCsv('Account', '', standardA)).status).toBe(403);
    expect((await allow(true)).profile.exportData).toBe(true);
    expect((await exportCsv('Account', '', standardA)).status).toBe(200);
  });

  it('exports every page, and refuses more than the limit', async () => {
    const { id, o } = await createObject();
    const max = LIST_VIEW_LIMITS.exportMaxRows;
    await bulk(id, max, {});
    const file = await exportCsv(o);
    const names = file.text.trim().split('\r\n').slice(1);
    expect(names).toHaveLength(max);
    expect(new Set(names).size).toBe(max);
    await bulk(id, 1, {});
    const refused = await exportCsv(o);
    expect(refused.status).toBe(422);
    const body = JSON.parse(refused.text) as ApiErrorBody;
    expect(body.code).toBe('EXPORT_TOO_MANY_ROWS');
    expect(body.message.ja).toContain('10001');
  });

  it("never holds another tenant's records", async () => {
    await addRecord('Account', { Name: 'テナントAの会社' });
    expect((await exportCsv('Account')).text).toContain('テナントAの会社');
    expect((await exportCsv('Account', '', adminB)).text).not.toContain('テナントA');
  });
});
