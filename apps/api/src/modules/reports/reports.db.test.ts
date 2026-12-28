/**
 * Reports (Milestone 6-F): real Nest app + PostgreSQL. Groups and summaries,
 * parent / child joins, relative dates, folders, permissions and field-level
 * security, deleted fields, CSV, tenant isolation. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import {
  type ApiErrorBody,
  type FieldReportUsage,
  type ListView,
  type RecordDetail,
  type RecordListResponse,
  type Report,
  type ReportGroup,
  type ReportResult,
  type ReportSummary,
  type ReportType,
  type TenantSettings,
  tenantToday,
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
/** Child of Account through Company__c; with a number, a date and a Date/Time. */
let deal: string;
let accounts: Record<'east' | 'west' | 'none', string>;

const send = <T>(method: string, path: string, body?: unknown, token = adminA) =>
  call<T>(api, path, { method, token, body });
async function ok<T>(result: Promise<{ status: number; body: T }>): Promise<T> {
  const { status, body } = await result;
  if (status >= 300) throw new Error(`${status} ${JSON.stringify(body)}`);
  return body;
}
const addRecord = async (o: string, data: Record<string, unknown>) =>
  (await ok(send<RecordDetail>('POST', `/records/${o}`, { data }))).id;
const addField = (o: string, body: Record<string, unknown>) =>
  ok(send('POST', `/metadata/objects/${o}/fields`, { labelJa: '項目', labelEn: 'Field', ...body }));
const runReport = (body: Record<string, unknown>, token = adminA) =>
  send<ReportResult>('POST', '/reports/run?locale=ja', { columns: ['Name'], ...body }, token);
const save = (body: Record<string, unknown>, token = adminA) =>
  send<Report>('POST', '/reports', { name: 'R', columns: ['Name'], ...body }, token);
const list = (token = adminA) => ok(call<ReportSummary[]>(api, '/reports', { token }));
const runSaved = (id: string, token = adminA) =>
  call<ReportResult>(api, `/reports/${id}/run?locale=ja`, { token });
const code = (body: unknown) => (body as ApiErrorBody).code;
const brief = (groups: ReportGroup[], key: string) =>
  groups.map((g) => [g.label, g.count, g.summaries[key]?.value]);

/** Column access of the Standard User profile. */
async function setFls(object: string, field: string, visible: boolean): Promise<void> {
  await withTenant(owner, A.tenantId, async (trx) => {
    const { id } = await trx
      .selectFrom('field_definitions as f')
      .innerJoin('object_definitions as o', 'o.id', 'f.object_id')
      .select('f.id')
      .where('o.tenant_id', '=', A.tenantId)
      .where('o.api_name', '=', object)
      .where('f.api_name', '=', field)
      .executeTakeFirstOrThrow();
    const flags = { visible, read_only: false };
    await trx
      .insertInto('field_permissions')
      .values({
        tenant_id: A.tenantId,
        profile_id: A.profileIds.get('standard_user')!,
        field_id: id,
        ...flags,
      })
      .onConflict((oc) => oc.columns(['tenant_id', 'profile_id', 'field_id']).doUpdateSet(flags))
      .execute();
  });
}

beforeAll(async () => {
  A = await createTenantFixture(owner, `reports-${run}-a`);
  B = await createTenantFixture(owner, `reports-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);

  const o = await ok(
    send<{ apiName: string }>('POST', '/metadata/objects', {
      apiName: `Rp_${run}`,
      labelJa: '案件',
      labelEn: 'Deal',
      pluralJa: '案件',
      pluralEn: 'Deals',
      deploymentStatus: 'deployed',
      allowReports: true,
    }),
  );
  deal = o.apiName;
  await addField(deal, {
    apiName: 'Size',
    type: 'number',
    settings: { length: 10, decimal_places: 0 },
  });
  await addField(deal, { apiName: 'Day', type: 'date' });
  await addField(deal, { apiName: 'At', type: 'datetime' });
  await addField(deal, {
    apiName: 'Rank',
    type: 'picklist',
    picklistValues: ['High', 'Low', 'Mid'],
  });
  await addField(deal, { apiName: 'Won', type: 'checkbox' });
  await addField(deal, {
    apiName: 'Double',
    type: 'formula',
    settings: { formula: 'Size__c * 2', return_type: 'number', decimal_places: 0 },
  });
  await addField(deal, {
    apiName: 'Company',
    type: 'lookup',
    labelJa: '会社',
    settings: {
      related_object_id: A.objectIds.get('Account'),
      related_list_label_ja: '案件',
      related_list_label_en: 'Deals',
      on_delete: 'clear',
    },
  });
  accounts = {
    east: await addRecord('Account', { Name: '東商事', Industry: 'IT', NumberOfEmployees: '100' }),
    west: await addRecord('Account', { Name: '西商事', Industry: 'Retail' }),
    none: await addRecord('Account', { Name: '案件なし商事', Industry: 'IT' }),
  };
  const rows: [string, string, string | null, string, string | null, string | null, boolean][] = [
    // Name, size, rank, day, at (UTC), company, won
    ['a', '10', 'High', '2026-03-31', '2026-03-31T14:59:59.000Z', accounts.east, true],
    ['b', '20', 'High', '2026-04-01', '2026-03-31T16:00:00.000Z', accounts.east, false],
    ['c', '60', 'Low', '2027-03-31', null, accounts.west, true],
    ['d', '1', null, '2027-04-01', null, null, false],
  ];
  for (const [Name, Size__c, Rank__c, Day__c, At__c, Company__c, Won__c] of rows) {
    await addRecord(deal, { Name, Size__c, Rank__c, Day__c, At__c, Company__c, Won__c });
  }
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `reports-${run}-%`).execute();
  await owner.destroy();
});

describe('groups and summaries', () => {
  it('one level: picklist order, blank last, every function, total from the rows', async () => {
    const { groups, totals, rows, rowCount, truncated } = await ok(
      runReport({
        objectApiName: deal,
        format: 'summary',
        groupings: [{ field: 'Rank__c' }],
        summaries: ['sum', 'avg', 'min', 'max'].map((fn) => ({ field: 'Size__c', fn })),
        sort: { field: 'Size__c', dir: 'desc' },
        columns: ['Name', 'Size__c', 'Double__c'],
      }),
    );
    expect(brief(groups, 'sum:Size__c')).toEqual([
      ['High', 2, '30'],
      ['Low', 1, '60'],
      [null, 1, '1'],
    ]);
    const values = Object.fromEntries(
      Object.entries(totals.summaries).map(([k, v]) => [k, v.value]),
    );
    // Not the average of the groups' averages (15, 60, 1).
    expect(values).toEqual({
      'sum:Size__c': '91',
      'avg:Size__c': '22.75',
      'min:Size__c': '1',
      'max:Size__c': '60',
    });
    expect(totals).toMatchObject({ count: 4, parentCount: null });
    expect(rows.map((r) => r.cells.Name!.value)).toEqual(['b', 'a', 'c', 'd']);
    expect(rows[0]!.cells.Double__c!.display).toBe('40');
    expect([rowCount, truncated]).toEqual([4, false]);
  });

  it('two levels, the second one by checkbox', async () => {
    const { groups, rows } = await ok(
      runReport({
        objectApiName: deal,
        format: 'summary',
        groupings: [{ field: 'Rank__c' }, { field: 'Won__c' }],
        summaries: [{ field: 'Size__c', fn: 'sum' }],
      }),
    );
    expect(brief(groups[0]!.groups, 'sum:Size__c')).toEqual([
      ['はい', 1, '10'],
      ['いいえ', 1, '20'],
    ]);
    expect(rows.map((r) => r.group)).toEqual([
      ['High', 'true'],
      ['High', 'false'],
      ['Low', 'true'],
      [null, 'false'],
    ]);
  });

  it('dates by month, quarter and fiscal year; Date/Time by the day in Tokyo', async () => {
    const labels = async (field: string, dateUnit: string) =>
      (
        await ok(
          runReport({
            objectApiName: deal,
            format: 'summary',
            groupings: [{ field, dateUnit }],
          }),
        )
      ).groups.map((g) => [g.label, g.count]);
    expect(await labels('Day__c', 'fiscal_year')).toEqual([
      ['2025年度', 1],
      ['2026年度', 2],
      ['2027年度', 1],
    ]);
    expect(await labels('Day__c', 'quarter')).toEqual([
      ['2025年度 第4四半期', 1],
      ['2026年度 第1四半期', 1],
      ['2026年度 第4四半期', 1],
      ['2027年度 第1四半期', 1],
    ]);
    expect((await labels('Day__c', 'month'))[0]).toEqual(['2026年3月', 1]);
    // 2026-03-31T16:00Z = 2026-04-01 01:00 in Tokyo.
    expect(await labels('At__c', 'fiscal_year')).toEqual([
      ['2025年度', 1],
      ['2026年度', 1],
      [null, 2],
    ]);
  });

  it('users are groups with their names; an empty report has zero totals', async () => {
    const report = { objectApiName: deal, format: 'summary', groupings: [{ field: 'OwnerId' }] };
    const { groups } = await ok(runReport(report));
    expect(groups.map((g) => [g.label, g.count])).toEqual([['admin', 4]]);
    const empty = await ok(
      runReport({
        ...report,
        summaries: [
          { field: 'Size__c', fn: 'sum' },
          { field: 'Size__c', fn: 'avg' },
        ],
        conditions: [{ field: 'Name', operator: 'eq', values: ['zzz'] }],
      }),
    );
    expect(empty).toMatchObject({ rowCount: 0, groups: [], rows: [], totals: { count: 0 } });
    expect(empty.totals.summaries['sum:Size__c']!.value).toBe('0');
    expect(empty.totals.summaries['avg:Size__c']!.value).toBeNull();
  });

  it('refuses fields that do not fit', async () => {
    const { status, body } = await runReport({
      objectApiName: deal,
      relationship: 'Company__c',
      format: 'summary',
      columns: ['Name', 'nope', 'parent.Nope'],
      groupings: [{ field: 'Double__c' }],
      summaries: [
        { field: 'Double__c', fn: 'sum' },
        // Would be added once per child.
        { field: 'parent.NumberOfEmployees', fn: 'sum' },
      ],
      conditions: [{ field: 'Double__c', operator: 'eq', values: ['1'] }],
    });
    expect(status).toBe(400);
    expect(fieldErrors(body).map((e) => e.path)).toEqual([
      'columns.1',
      'columns.2',
      'conditions.0.operator',
      'groupings.0.field',
      'summaries.0.field',
      'summaries.1.field',
    ]);
  });
});

describe('parent and children', () => {
  const base = () => ({
    objectApiName: deal,
    relationship: 'Company__c',
    format: 'tabular',
    columns: ['parent.Name', 'Name', 'Size__c'],
    sort: { field: 'Name', dir: 'asc' },
  });
  const cells = (result: ReportResult) =>
    result.rows.map((r) => [r.cells['parent.Name']!.value, r.cells.Name!.value]);

  it('inner: only parents with children, and children with a parent', async () => {
    const result = await ok(runReport(base()));
    expect(cells(result)).toEqual([
      ['東商事', 'a'],
      ['東商事', 'b'],
      ['西商事', 'c'],
    ]);
    expect(result.totals).toMatchObject({ count: 3, parentCount: 2 });
  });

  it('left: parents without children too, with blank child columns', async () => {
    const result = await ok(runReport({ ...base(), join: 'left' }));
    expect(cells(result).at(-1)).toEqual(['案件なし商事', null]);
    expect(result.rows.at(-1)).toMatchObject({ id: null, parentId: accounts.none });
    expect(result.rowCount).toBe(4);
    expect(result.totals).toMatchObject({ count: 3, parentCount: 3 });
  });

  it('子の件数 = 0 finds the parents without children', async () => {
    const count = (operator: string, value: string, join = 'left') =>
      runReport({
        ...base(),
        join,
        conditions: [{ field: '@childCount', operator, values: [value] }],
      });
    expect(cells(await ok(count('eq', '0')))).toEqual([['案件なし商事', null]]);
    expect(cells(await ok(count('gte', '2')))).toEqual([
      ['東商事', 'a'],
      ['東商事', 'b'],
    ]);
    expect((await ok(count('eq', '0', 'inner'))).rowCount).toBe(0);
    // A child's blank name says the same.
    const blank = await ok(
      runReport({
        ...base(),
        join: 'left',
        conditions: [{ field: 'Name', operator: 'blank', values: [] }],
      }),
    );
    expect(cells(blank)).toEqual([['案件なし商事', null]]);
    // Only with a parent.
    const alone = await runReport({
      objectApiName: deal,
      format: 'tabular',
      conditions: [{ field: '@childCount', operator: 'eq', values: ['0'] }],
    });
    expect(alone.status).toBe(400);
  });

  it('groups by a field of the parent; a deleted child is not counted', async () => {
    const id = await addRecord(deal, { Name: 'x', Size__c: '5', Company__c: accounts.none });
    await ok(send('DELETE', `/records/${deal}/${id}`));
    const { groups } = await ok(
      runReport({
        ...base(),
        join: 'left',
        format: 'summary',
        groupings: [{ field: 'parent.Industry' }, { field: 'parent.Name' }],
        summaries: [{ field: 'Size__c', fn: 'sum' }],
      }),
    );
    expect(brief(groups, 'sum:Size__c')).toEqual([
      ['情報通信', 2, '30'],
      ['小売', 1, '60'],
    ]);
    const none = groups[0]!.groups.find((g) => g.label === '案件なし商事');
    expect(none).toMatchObject({ count: 0, parentCount: 1 });
  });

  it('types: objects and their relationships', async () => {
    const types = await ok(call<ReportType[]>(api, '/reports/types', { token: standardA }));
    const of = (child: string) =>
      types.filter((t) => t.object.apiName === child).map((t) => t.parent?.apiName ?? null);
    expect(of('Opportunity')).toEqual([null, 'Account']);
    expect(of(deal)).toEqual([null, 'Account']);
  });
});

describe('relative dates', () => {
  const thisYear = { field: 'Day__c', operator: 'eq', values: ['THIS_FISCAL_YEAR'] };

  it('follow the fiscal year of the tenant, in reports and list views', async () => {
    const o = deal;
    const today = tenantToday();
    const names: Record<string, string> = {};
    // Today's month is always in the fiscal year that starts in it; last month never is.
    const month = Number(today.slice(5, 7));
    const lastMonth = new Date(Date.UTC(Number(today.slice(0, 4)), month - 1, 0));
    names.now = await addRecord(o, { Name: 'now', Day__c: today });
    names.before = await addRecord(o, {
      Name: 'before',
      Day__c: lastMonth.toISOString().slice(0, 10),
    });
    const only = {
      field: 'Name',
      operator: 'neq',
      values: ['zzz'],
    };
    const found = async () => {
      const report = await ok(
        runReport({
          objectApiName: o,
          format: 'tabular',
          conditions: [thisYear, only],
          sort: { field: 'Name', dir: 'asc' },
        }),
      );
      return report.rows
        .map((r) => String(r.cells.Name!.value))
        .filter((n) => n === 'now' || n === 'before');
    };
    const setMonth = (fiscalYearStartMonth: number, token = adminA) =>
      send<TenantSettings>('PUT', '/tenant-settings', { fiscalYearStartMonth }, token);

    expect((await setMonth(5, standardA)).status).toBe(403);
    expect((await setMonth(13)).status).toBe(400);
    await ok(setMonth(month));
    expect(await found()).toEqual(['now']);
    const view = await ok(
      send<ListView>('POST', `/records/${o}/list-views`, {
        name: '今年度',
        columns: ['Name'],
        conditions: [thisYear],
      }),
    );
    const inView = async () =>
      (
        await ok(call<RecordListResponse>(api, `/records/${o}?view=${view.id}`, { token: adminA }))
      ).records
        .map((r) => r.name)
        .filter((n) => n === 'now' || n === 'before')
        .sort();
    expect(await inView()).toEqual(['now']);

    // Starting one month earlier, last month is in the same year.
    await ok(setMonth(month === 1 ? 12 : month - 1));
    expect(await found()).toEqual(['before', 'now']);
    expect(await inView()).toEqual(['before', 'now']);
    // Another tenant keeps its own.
    expect(
      (await ok(call<TenantSettings>(api, '/tenant-settings', { token: adminB })))
        .fiscalYearStartMonth,
    ).toBe(4);
    await ok(setMonth(4));
    for (const id of Object.values(names)) await ok(send('DELETE', `/records/${o}/${id}`));
  });
});

describe('folders', () => {
  const tabular = () => ({ objectApiName: deal, format: 'tabular' });

  it('public samples for every tenant', async () => {
    const samples = (await list(standardA)).filter((r) => r.ownerName === null);
    expect(samples.map((r) => r.name).sort()).toEqual(
      [
        'フェーズ別 商談',
        '担当者別 商談',
        '業種別 取引先',
        '状況別 リード',
        // For the default dashboard (6-G): numbers without a chart of their own.
        'オープン商談',
        '成約商談（今年度）',
        '新規リード',
      ].sort(),
    );
    for (const { id, folder, editable, format } of samples) {
      expect([folder, editable]).toEqual(['public', false]);
      const result = await ok(runSaved(id, standardA));
      expect(result.columns.length).toBeGreaterThan(3);
      expect(result.chart !== null).toBe(format === 'summary');
    }
  });

  it('a private report is only for its owner, not even for admins', async () => {
    const mine = await ok(save({ ...tabular(), name: '私の' }, standardA));
    expect(mine).toMatchObject({ folder: 'private', editable: true, status: 'ok' });
    expect((await list(adminA)).some((r) => r.id === mine.id)).toBe(false);
    for (const [method, path] of [
      ['GET', ''],
      ['GET', '/run'],
      ['GET', '/export'],
      ['DELETE', ''],
    ] as const) {
      expect((await send(method, `/reports/${mine.id}${path}`)).status).toBe(404);
    }
    const body = { ...tabular(), name: '新しい名前', columns: ['Size__c'] };
    const edited = await ok(send<Report>('PUT', `/reports/${mine.id}`, body, standardA));
    expect(edited).toMatchObject({ name: '新しい名前', definition: { columns: ['Size__c'] } });
    expect((await send('DELETE', `/reports/${mine.id}`, {}, standardA)).status).toBe(204);
  });

  it('only admins manage the public folder; others run and copy', async () => {
    const body = { ...tabular(), name: '公開', folder: 'public', columns: ['Name'] };
    expect((await save(body, standardA)).status).toBe(403);
    const shared = await ok(save(body));
    const seen = (await list(standardA)).find((r) => r.id === shared.id);
    expect(seen).toMatchObject({ folder: 'public', editable: false });
    expect((await runSaved(shared.id, standardA)).status).toBe(200);
    for (const folder of ['public', 'private']) {
      const put = await send('PUT', `/reports/${shared.id}`, { ...body, folder }, standardA);
      expect(put.status).toBe(403);
    }
    expect((await send('DELETE', `/reports/${shared.id}`, {}, standardA)).status).toBe(403);
    // A copy is a new private report of the user.
    const { definition } = await ok(
      call<Report>(api, `/reports/${shared.id}`, { token: standardA }),
    );
    const conditions = definition.conditions.map(({ field, operator, values }) => ({
      field,
      operator,
      values,
    }));
    const copy = await ok(save({ ...definition, conditions, name: 'コピー' }, standardA));
    expect(copy).toMatchObject({ folder: 'private', editable: true });
    // Making it public needs an admin too.
    const publish = { ...body, name: 'コピー' };
    expect((await send('PUT', `/reports/${copy.id}`, publish, standardA)).status).toBe(403);
  });
});

describe('permissions', () => {
  const setRead = (objectId: string, canRead: boolean) =>
    owner
      .updateTable('object_permissions')
      .set({ can_read: canRead, can_create: canRead, can_edit: canRead, can_delete: false })
      .where('object_id', '=', objectId)
      .where('profile_id', '=', A.profileIds.get('standard_user')!)
      .execute();

  it('needs read access to every object of the report', async () => {
    const report = await ok(
      save({
        objectApiName: deal,
        relationship: 'Company__c',
        format: 'tabular',
        folder: 'public',
        columns: ['Name', 'parent.Name'],
      }),
    );
    expect((await runSaved(report.id, standardA)).status).toBe(200);
    await setRead(A.objectIds.get('Account')!, false);
    try {
      expect((await runSaved(report.id, standardA)).status).toBe(404);
      expect((await list(standardA)).some((r) => r.id === report.id)).toBe(false);
      const direct = await runReport(
        { objectApiName: deal, relationship: 'Company__c', format: 'tabular' },
        standardA,
      );
      expect(direct.status).toBe(400);
      expect(
        (await runReport({ objectApiName: 'Account', format: 'tabular' }, standardA)).status,
      ).toBe(403);
      // Grouping by a lookup would show the names of its records.
      const byCompany = await runReport(
        { objectApiName: deal, format: 'summary', groupings: [{ field: 'Company__c' }] },
        standardA,
      );
      expect(byCompany.status).toBe(400);
    } finally {
      await setRead(A.objectIds.get('Account')!, true);
    }
  });

  it('Allow Reports off: unknown everywhere, and back when it is on again', async () => {
    const report = await ok(
      save({ objectApiName: deal, format: 'tabular', folder: 'public', name: 'off' }),
    );
    const allow = (allowReports: boolean) =>
      ok(send('PATCH', `/metadata/objects/${deal}`, { allowReports }));
    await allow(false);
    expect((await runSaved(report.id)).status).toBe(404);
    expect((await runReport({ objectApiName: deal, format: 'tabular' })).status).toBe(404);
    const types = await ok(call<ReportType[]>(api, '/reports/types', { token: adminA }));
    expect(types.some((t) => t.object.apiName === deal)).toBe(false);
    await allow(true);
    expect((await runSaved(report.id)).status).toBe(200);
  });

  it('hidden fields: left out as columns, no result as filter or group', async () => {
    const name = { objectApiName: deal, folder: 'public' };
    const summary = { ...name, format: 'summary', groupings: [{ field: 'Rank__c' }] };
    const plain = await ok(
      save({
        ...summary,
        columns: ['Name', 'Size__c'],
        summaries: [{ field: 'Size__c', fn: 'sum' }],
        chart: { type: 'bar', measure: 'sum:Size__c' },
        sort: { field: 'Size__c', dir: 'asc' },
      }),
    );
    const filtered = await ok(
      save({
        ...name,
        format: 'tabular',
        conditions: [{ field: 'Size__c', operator: 'gt', values: ['15'] }],
      }),
    );
    const grouped = await ok(save(summary));
    await setFls(deal, 'Size__c', false);
    try {
      const result = await ok(runSaved(plain.id, standardA));
      expect(result.columns.map((c) => c.key)).toEqual(['Name']);
      expect(result).toMatchObject({ summaries: [], chart: null });
      expect(JSON.stringify(result)).not.toContain('Size__c');

      const refused = await runSaved(filtered.id, standardA);
      expect([refused.status, code(refused.body)]).toEqual([409, 'REPORT_NO_ACCESS']);
      const seen = await ok(call<Report>(api, `/reports/${filtered.id}`, { token: standardA }));
      expect(seen.definition.conditions).toEqual([
        { field: null, operator: 'gt', values: [], status: 'no_access' },
      ]);
      expect((await runSaved(filtered.id)).status).toBe(200);
      for (const body of [
        { columns: ['Size__c'] },
        { sort: { field: 'Size__c', dir: 'asc' } },
        { conditions: [{ field: 'Size__c', operator: 'gt', values: ['1'] }] },
      ]) {
        const direct = await runReport(
          { objectApiName: deal, format: 'tabular', ...body },
          standardA,
        );
        expect(fieldErrors(direct.body).map((e) => e.code)).toEqual(['FIELD_UNKNOWN']);
      }
      await setFls(deal, 'Rank__c', false);
      expect((await runSaved(grouped.id, standardA)).status).toBe(409);
      await setFls(deal, 'Company__c', false);
      const types = await ok(call<ReportType[]>(api, '/reports/types', { token: standardA }));
      expect(types.filter((t) => t.object.apiName === deal)).toHaveLength(1);
    } finally {
      for (const f of ['Size__c', 'Rank__c', 'Company__c']) await setFls(deal, f, true);
    }
  });

  it('CSV needs 「データのエクスポート」; groups first, dangerous texts escaped', async () => {
    const id = await addRecord(deal, { Name: '=1+1', Size__c: '-5', Rank__c: 'Mid' });
    const report = await ok(
      save({
        objectApiName: deal,
        name: '出力/テスト',
        folder: 'public',
        format: 'summary',
        columns: ['Name', 'Size__c'],
        groupings: [{ field: 'Rank__c' }],
        sort: { field: 'Size__c', dir: 'asc' },
      }),
    );
    const download = (token: string) =>
      fetch(`${api.baseUrl}/reports/${report.id}/export?locale=ja`, {
        headers: { cookie: `novacrm_sid=${token}` },
      });
    const res = await download(standardA);
    expect(res.status).toBe(200);
    expect(decodeURIComponent(res.headers.get('content-disposition')!)).toContain('出力_テスト_');
    const bytes = Buffer.from(await res.arrayBuffer());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString('utf8').slice(1).split('\r\n')).toEqual([
      expect.stringContaining('項目'),
      'High,a,10',
      'High,b,20',
      'Low,c,60',
      "Mid,'=1+1,-5",
      ',d,1',
      '',
    ]);
    const profile = A.profileIds.get('standard_user')!;
    const setExport = (export_data: boolean) =>
      owner.updateTable('profiles').set({ export_data }).where('id', '=', profile).execute();
    await setExport(false);
    expect((await download(standardA)).status).toBe(403);
    await setExport(true);
    await ok(send('DELETE', `/records/${deal}/${id}`));
  });
});

it('a deleted field: warned before, column gone, filter needs fixing', async () => {
  await addField(deal, { apiName: 'Gone', type: 'text' });
  const base = { objectApiName: deal, format: 'tabular', folder: 'public' };
  const column = await ok(save({ ...base, name: 'col', columns: ['Name', 'Gone__c'] }));
  const filter = await ok(
    save({
      ...base,
      name: 'filter',
      conditions: [{ field: 'Gone__c', operator: 'eq', values: ['x'] }],
    }),
  );
  const field = `/metadata/objects/${deal}/fields/Gone__c`;
  const usage = await ok(call<FieldReportUsage[]>(api, `${field}/reports`, { token: adminA }));
  expect(usage.map((u) => [u.name, u.breaks])).toEqual([
    ['col', false],
    ['filter', true],
  ]);
  expect((await call(api, `${field}/reports`, { token: standardA })).status).toBe(403);
  await ok(send('DELETE', field));
  expect((await ok(runSaved(column.id))).columns.map((c) => c.key)).toEqual(['Name']);
  const broken = await runSaved(filter.id);
  expect([broken.status, code(broken.body)]).toEqual([409, 'REPORT_NEEDS_FIX']);
});

it('at most 2,000 detail rows, while totals count every row; too many groups', async () => {
  const objectId = await owner
    .selectFrom('object_definitions')
    .select('id')
    .where('tenant_id', '=', B.tenantId)
    .where('api_name', '=', 'Lead')
    .executeTakeFirstOrThrow();
  await sql`
    insert into records (tenant_id, object_id, name, owner_id, created_by, updated_by, data)
    select ${B.tenantId}::uuid, ${objectId.id}::uuid, 'L' || i, u, u, u,
      jsonb_build_object('Company', 'C' || i, 'Status', case when i % 2 = 0 then 'New' else 'Working' end)
    from generate_series(1, 2005) i, (select ${B.admin.id}::uuid as u) x
  `.execute(owner);
  const report = { objectApiName: 'Lead', format: 'summary', columns: ['Company'] };
  const result = await ok(runReport({ ...report, groupings: [{ field: 'Status' }] }, adminB));
  expect(result.rows).toHaveLength(2000);
  expect(result).toMatchObject({ rowCount: 2005, truncated: true, totals: { count: 2005 } });
  expect(result.groups.map((g) => g.count)).toEqual([1002, 1003]);
  const many = await runReport({ ...report, groupings: [{ field: 'Company' }] }, adminB);
  expect([many.status, code(many.body)]).toEqual([422, 'REPORT_TOO_MANY_GROUPS']);
});

describe('tenant isolation', () => {
  it('reports of another tenant are unknown, and its records never counted', async () => {
    const report = await ok(
      save({ objectApiName: 'Account', format: 'tabular', folder: 'public', name: 'A only' }),
    );
    expect((await list(adminB)).some((r) => r.id === report.id)).toBe(false);
    for (const path of ['', '/run', '/export']) {
      expect((await send('GET', `/reports/${report.id}${path}`, undefined, adminB)).status).toBe(
        404,
      );
    }
    expect((await send('DELETE', `/reports/${report.id}`, {}, adminB)).status).toBe(404);
    const own = await ok(runReport({ objectApiName: 'Account', format: 'tabular' }, adminB));
    expect(own.rowCount).toBe(0);
    expect((await runReport({ objectApiName: deal, format: 'tabular' }, adminB)).status).toBe(404);
  });
});
