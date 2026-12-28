/**
 * List views (Milestone 6-E): real Nest app + PostgreSQL. Filters (every kind of
 * field, logic), built-in views, own / shared views, deleted and hidden fields,
 * the last used view, tenant isolation. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type {
  ApiErrorBody,
  FieldListViewUsage,
  FilterOperator,
  ListView,
  ListViewsResponse,
  RecordDetail,
  RecordListResponse,
} from '@novacrm/shared';
import type { Kysely } from 'kysely';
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

const send = <T>(method: string, path: string, body: unknown, token = adminA) =>
  call<T>(api, path, { method, token, body });

async function ok<T>(result: Promise<{ status: number; body: T }>): Promise<T> {
  const { status, body } = await result;
  if (status >= 300) throw new Error(`${status} ${JSON.stringify(body)}`);
  return body;
}

async function createObject(): Promise<string> {
  const apiName = `Vw_${run}_${++counter}`;
  const o = await ok(
    send<{ apiName: string }>('POST', '/metadata/objects', {
      apiName,
      labelJa: '案件',
      labelEn: 'Deal',
      pluralJa: '案件',
      pluralEn: 'Deals',
      deploymentStatus: 'deployed',
      hasTab: true,
    }),
  );
  return o.apiName;
}
const addField = (o: string, body: Record<string, unknown>) =>
  ok(
    send<{ apiName: string }>('POST', `/metadata/objects/${o}/fields`, {
      labelJa: '項目',
      labelEn: 'Field',
      ...body,
    }),
  );
const addRecord = (o: string, data: Record<string, unknown>, token = adminA) =>
  ok(send<RecordDetail>('POST', `/records/${o}`, { data }, token));
const createView = (o: string, body: Record<string, unknown>, token = adminA) =>
  send<ListView>(
    'POST',
    `/records/${o}/list-views`,
    { name: 'V', columns: ['Name'], ...body },
    token,
  );
const listOf = (o: string, view: string, token = adminA, query = '') =>
  call<RecordListResponse>(api, `/records/${o}?view=${view}${query}`, { token });
const viewsOf = async (o: string, token = adminA) =>
  ok(call<ListViewsResponse>(api, `/records/${o}/list-views`, { token }));
const names = async (o: string, view: string, token = adminA) => {
  const page = await ok(listOf(o, view, token));
  expect(page.totalCount).toBe(page.records.length);
  return page.records.map((r) => r.name).sort();
};

beforeAll(async () => {
  A = await createTenantFixture(owner, `views-${run}-a`);
  B = await createTenantFixture(owner, `views-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `views-${run}-%`).execute();
  await owner.destroy();
});

describe('filters', () => {
  let o: string;

  beforeAll(async () => {
    o = await createObject();
    await addField(o, { apiName: 'Txt__c', type: 'text' });
    await addField(o, {
      apiName: 'Num__c',
      type: 'number',
      settings: { length: 10, decimal_places: 2 },
    });
    await addField(o, { apiName: 'Day__c', type: 'date' });
    await addField(o, { apiName: 'At__c', type: 'datetime' });
    await addField(o, { apiName: 'Time__c', type: 'time' });
    await addField(o, { apiName: 'Chk__c', type: 'checkbox' });
    await addField(o, {
      apiName: 'Formula__c',
      type: 'formula',
      settings: { formula: '1+1', return_type: 'number', decimal_places: 0 },
    });
    for (const [apiName, type] of [
      ['Pick__c', 'picklist'],
      ['Multi__c', 'multi_picklist'],
    ]) {
      await addField(o, {
        apiName,
        type,
        picklistValues: ['New', 'Won', 'Lost'],
      });
    }
    await addField(o, {
      apiName: 'Acc__c',
      type: 'lookup',
      settings: { related_object_id: A.objectIds.get('Account')! },
    });
    const account = await addRecord('Account', { Name: 'サクラ商事' });
    await addRecord(o, {
      Name: 'full',
      Txt__c: 'ＡＢＣ カタカナ 100%',
      Num__c: '10.5',
      Day__c: '2026-12-28',
      // 2026-12-29 00:30 in Tokyo
      At__c: '2026-12-28T15:30:00Z',
      Time__c: '09:30',
      Chk__c: true,
      Pick__c: 'Won',
      Multi__c: ['New', 'Won'],
      Acc__c: account.id,
    });
    await addRecord(o, {
      Name: 'other',
      Txt__c: 'xyz',
      Num__c: '9',
      Day__c: '2027-01-01',
      At__c: '2026-12-28T14:59:59Z',
      Time__c: '18:00',
      Pick__c: 'New',
      Multi__c: ['Lost'],
    });
    await addRecord(o, { Name: 'empty' });
  });

  it.each<[string, FilterOperator, string[], string[]]>([
    ['Name', 'eq', ['FULL'], ['full']],
    ['Txt__c', 'contains', ['abc かたかな'], ['full']],
    ['Txt__c', 'contains', ['0%'], ['full']],
    ['Txt__c', 'contains', ['_'], []],
    ['Txt__c', 'starts_with', ['ab'], ['full']],
    ['Txt__c', 'starts_with', ['bc'], []],
    ['Txt__c', 'neq', ['XYZ'], ['empty', 'full']],
    ['Txt__c', 'not_contains', ['xy'], ['empty', 'full']],
    ['Txt__c', 'blank', [], ['empty']],
    ['Txt__c', 'not_blank', [], ['full', 'other']],
    ['Num__c', 'eq', ['10.50'], ['full']],
    ['Num__c', 'gt', ['9'], ['full']],
    ['Num__c', 'gte', ['9'], ['full', 'other']],
    ['Num__c', 'lt', ['10'], ['other']],
    ['Num__c', 'lte', ['9'], ['other']],
    ['Num__c', 'neq', ['9'], ['empty', 'full']],
    ['Day__c', 'eq', ['2026-12-28'], ['full']],
    ['Day__c', 'gt', ['2026-12-28'], ['other']],
    ['Day__c', 'lte', ['2026-12-28'], ['full']],
    // Date/Time: days in Tokyo.
    ['At__c', 'eq', ['2026-12-28'], ['other']],
    ['At__c', 'eq', ['2026-12-29'], ['full']],
    ['At__c', 'gt', ['2026-12-28'], ['full']],
    ['At__c', 'lte', ['2026-12-28'], ['other']],
    ['At__c', 'lt', ['2026-12-28'], []],
    ['Time__c', 'lt', ['12:00'], ['full']],
    ['Chk__c', 'eq', ['true'], ['full']],
    ['Chk__c', 'eq', ['false'], ['empty', 'other']],
    ['Pick__c', 'eq', ['won', 'Lost'], ['full']],
    ['Pick__c', 'neq', ['Won'], ['empty', 'other']],
    ['Multi__c', 'contains', ['Won', 'Lost'], ['full', 'other']],
    ['Multi__c', 'not_contains', ['Won'], ['empty', 'other']],
    ['Multi__c', 'blank', [], ['empty']],
    ['Acc__c', 'contains', ['さくら'], ['full']],
    ['Acc__c', 'neq', ['サクラ商事'], ['empty', 'other']],
    ['Acc__c', 'blank', [], ['empty', 'other']],
    ['OwnerId', 'contains', ['admin'], ['empty', 'full', 'other']],
    ['CreatedDate', 'lt', ['2020-01-01'], []],
    ['CreatedDate', 'gte', ['2020-01-01'], ['empty', 'full', 'other']],
  ])('%s %s %j', async (field, operator, values, expected) => {
    const view = await ok(createView(o, { conditions: [{ field, operator, values }] }));
    expect(await names(o, view.id)).toEqual(expected);
    await send('DELETE', `/records/${o}/list-views/${view.id}`, {});
  });

  it('1 AND (2 OR 3), with search and order on top', async () => {
    const view = await ok(
      createView(o, {
        name: 'logic',
        conditions: [
          { field: 'Num__c', operator: 'not_blank' },
          { field: 'Pick__c', operator: 'eq', values: ['Won'] },
          { field: 'Txt__c', operator: 'eq', values: ['xyz'] },
        ],
        logic: '1 AND (2 OR 3)',
        sort: { field: 'Num__c', dir: 'desc' },
      }),
    );
    const page = await ok(listOf(o, view.id));
    expect(page.records.map((r) => r.name)).toEqual(['full', 'other']);
    const asc = await ok(listOf(o, view.id, adminA, '&sort=Num__c&dir=asc'));
    expect(asc.records.map((r) => r.name)).toEqual(['other', 'full']);
    expect((await ok(listOf(o, view.id, adminA, '&q=xyz'))).totalCount).toBe(1);

    // Pages follow the view's own order.
    const first = await ok(listOf(o, view.id, adminA, '&limit=1'));
    const second = await ok(listOf(o, view.id, adminA, `&limit=1&cursor=${first.nextCursor}`));
    expect([...first.records, ...second.records].map((r) => r.name)).toEqual(['full', 'other']);
    expect(second.nextCursor).toBeNull();
  });

  it('refuses unknown fields, operators, values, logic and columns, all at once', async () => {
    const res = await createView(o, {
      conditions: [
        { field: 'Nope__c', operator: 'eq', values: ['1'] },
        { field: 'Formula__c', operator: 'eq', values: ['2'] },
        { field: 'Num__c', operator: 'eq', values: ['1; drop table records --'] },
      ],
      logic: '1 AND 2 OR 3',
      columns: ['Name', 'name', 'Nope__c'],
      sort: { field: 'Formula__c', dir: 'asc' },
      kanban: { groupBy: 'Txt__c', sumField: 'Num__c' },
    });
    expect(res.status).toBe(400);
    expect(fieldErrors(res.body).map((e) => [e.path, e.code])).toEqual([
      ['conditions.0.field', 'FIELD_UNKNOWN'],
      ['conditions.1.operator', 'FIELD_NOT_FILTERABLE'],
      ['conditions.2.values', 'FIELD_INVALID_NUMBER'],
      ['logic', 'FIELD_INVALID'],
      ['columns.1', 'FIELD_DUPLICATE'],
      ['columns.2', 'FIELD_UNKNOWN'],
      ['sort.field', 'FIELD_NOT_SORTABLE'],
      ['kanban.groupBy', 'FIELD_INVALID'],
      ['kanban.sumField', 'FIELD_INVALID'],
    ]);
  });
});

describe('built-in views', () => {
  it('mine = own records; recent = last viewed first, per object', async () => {
    const o = await createObject();
    const other = await createObject();
    const a = await addRecord(o, { Name: 'a' });
    const b = await addRecord(o, { Name: 'b' }, standardA);
    const c = await addRecord(o, { Name: 'c' });
    const x = await addRecord(other, { Name: 'x' });
    expect(await names(o, 'all')).toEqual(['a', 'b', 'c']);
    expect(await names(o, 'mine')).toEqual(['a', 'c']);
    expect(await names(o, 'mine', standardA)).toEqual(['b']);

    for (const [object, id] of [
      [o, c.id],
      [other, x.id],
      [o, a.id],
      [o, b.id],
      [o, c.id],
    ]) {
      await send('POST', `/records/${object}/${id}/viewed`, {});
    }
    const first = await ok(listOf(o, 'recent', adminA, '&limit=2'));
    expect(first.records.map((r) => r.name)).toEqual(['c', 'b']);
    const next = await ok(listOf(o, 'recent', adminA, `&limit=2&cursor=${first.nextCursor}`));
    expect(next.records.map((r) => r.name)).toEqual(['a']);
    expect(await names(o, 'recent', standardA)).toEqual([]);
  });

  it('unknown views are 404', async () => {
    expect((await listOf('Account', 'nope')).status).toBe(404);
    expect((await listOf('Account', randomUUID())).status).toBe(404);
  });
});

describe('own and shared views', () => {
  it('a private view is unknown to everybody else; a shared one is read-only for non-admins', async () => {
    const o = await createObject();
    const body = { name: 'x', columns: ['Name'] };
    const mine = await ok(createView(o, { name: '私の' }, standardA));
    expect(mine).toMatchObject({ editable: true, shared: false, status: 'ok' });
    const path = `/records/${o}/list-views/${mine.id}`;
    expect((await viewsOf(o)).views).toEqual([]);
    expect((await listOf(o, mine.id)).status).toBe(404);
    expect((await send('PATCH', path, { name: 'x' })).status).toBe(404);
    expect((await send('PUT', path, body)).status).toBe(404);
    expect((await send('DELETE', path, {})).status).toBe(404);

    // Only admins share.
    expect((await createView(o, { shared: true }, standardA)).status).toBe(403);
    expect((await send('PUT', path, { ...body, shared: true }, standardA)).status).toBe(403);

    const shared = await ok(createView(o, { name: '全員用', shared: true }));
    const seen = (await viewsOf(o, standardA)).views;
    expect(seen.map((v) => [v.name, v.shared, v.editable])).toEqual([
      ['全員用', true, false],
      ['私の', false, true],
    ]);
    const sharedPath = `/records/${o}/list-views/${shared.id}`;
    expect((await listOf(o, shared.id, standardA)).status).toBe(200);
    expect((await send('PATCH', sharedPath, { name: 'x' }, standardA)).status).toBe(403);
    expect((await send('PUT', sharedPath, body, standardA)).status).toBe(403);
    expect((await send('DELETE', sharedPath, {}, standardA)).status).toBe(403);

    expect((await ok(send<ListView>('PATCH', path, { name: '改名' }, standardA))).name).toBe(
      '改名',
    );
    const updated = await ok(
      send<ListView>('PUT', path, { name: 'v2', columns: ['OwnerId', 'Name'] }, standardA),
    );
    expect(updated.columns).toEqual(['OwnerId', 'Name']);
    expect((await send('DELETE', path, {}, standardA)).status).toBe(204);
    expect((await viewsOf(o, standardA)).views.map((v) => v.name)).toEqual(['全員用']);
  });

  it('remembers the last view per user and object; a deleted view falls back to all', async () => {
    const o = await createObject();
    const last = async (token = adminA) => (await viewsOf(o, token)).last;
    const setLast = (body: unknown, token = adminA) =>
      send('PUT', `/records/${o}/list-views/last`, body, token);
    expect(await last()).toEqual({ view: 'all', display: 'table' });
    const view = await ok(createView(o, { shared: true }));
    expect((await setLast({ view: view.id, display: 'kanban' })).status).toBe(204);
    expect((await setLast({ view: 'mine' }, standardA)).status).toBe(204);
    expect(await last()).toEqual({ view: view.id, display: 'kanban' });
    expect(await last(standardA)).toEqual({ view: 'mine', display: 'table' });
    expect((await viewsOf('Account')).last.view).toBe('all');
    await send('DELETE', `/records/${o}/list-views/${view.id}`, {});
    expect(await last()).toEqual({ view: 'all', display: 'table' });

    const secret = await ok(createView(o, {}, standardA));
    expect((await setLast({ view: secret.id })).status).toBe(404);
  });
});

describe('deleted and hidden fields', () => {
  it('a deleted field leaves the columns; a filter on it makes the view need fixing', async () => {
    const o = await createObject();
    for (const apiName of ['Gone__c', 'Stay__c']) {
      await addField(o, { apiName, type: 'text' });
    }
    await addRecord(o, { Name: 'r', Gone__c: 'x' });
    const inColumn = await ok(
      createView(
        o,
        {
          name: 'column',
          columns: ['Name', 'Gone__c', 'Stay__c'],
          sort: { field: 'Gone__c', dir: 'desc' },
        },
        standardA,
      ),
    );
    const inFilter = await ok(
      createView(o, {
        name: 'filter',
        shared: true,
        conditions: [
          { field: 'Stay__c', operator: 'blank' },
          { field: 'Gone__c', operator: 'eq', values: ['x'] },
        ],
      }),
    );
    await createView(o, { name: 'unrelated' });

    const usagePath = `/metadata/objects/${o}/fields/Gone__c`;
    const usage = await ok(
      call<FieldListViewUsage[]>(api, `${usagePath}/list-views`, { token: adminA }),
    );
    expect(
      usage.map(({ name, shared, ownerName, inFilter: f }) => [name, shared, ownerName, f]),
    ).toEqual([
      ['column', false, 'standard', false],
      ['filter', true, 'admin', true],
    ]);
    expect((await call(api, `${usagePath}/list-views`, { token: standardA })).status).toBe(403);

    expect((await send('DELETE', usagePath, {})).status).toBe(204);
    const views = (await viewsOf(o, standardA)).views;
    expect(views.find((v) => v.id === inColumn.id)).toMatchObject({
      status: 'ok',
      columns: ['Name', 'Stay__c'],
      sort: null,
    });
    expect(views.find((v) => v.id === inFilter.id)).toMatchObject({
      status: 'needs_fix',
      conditions: [
        { field: 'Stay__c', status: 'ok' },
        { field: null, status: 'needs_fix', values: ['x'] },
      ],
    });
    const refused = await listOf(o, inFilter.id);
    expect(refused.status).toBe(409);
    expect((refused.body as unknown as ApiErrorBody).code).toBe('LIST_VIEW_NEEDS_FIX');

    // A new field with the same name does not bring the old condition back.
    await addField(o, { apiName: 'Gone__c', type: 'text' });
    expect((await listOf(o, inFilter.id)).status).toBe(409);
    // Fixed by saving valid conditions.
    await ok(
      send('PUT', `/records/${o}/list-views/${inFilter.id}`, {
        name: 'filter',
        shared: true,
        columns: ['Name'],
        conditions: [{ field: 'Stay__c', operator: 'blank' }],
      }),
    );
    expect(await names(o, inFilter.id, standardA)).toEqual(['r']);
  });

  it('a filter on a field hidden from the caller: no records, and no field name or value', async () => {
    const o = await createObject();
    await addField(o, { apiName: 'Secret__c', type: 'text' });
    await withTenant(owner, A.tenantId, (trx) =>
      trx
        .updateTable('field_permissions')
        .set({ visible: false })
        .where('profile_id', '=', A.profileIds.get('standard_user')!)
        .where('field_id', 'in', (eb) =>
          eb
            .selectFrom('field_definitions as f')
            .innerJoin('object_definitions as d', 'd.id', 'f.object_id')
            .select('f.id')
            .where('d.api_name', '=', o)
            .where('f.api_name', '=', 'Secret__c'),
        )
        .execute(),
    );
    await addRecord(o, { Name: 'r', Secret__c: 'salary-900' });
    const view = await ok(
      createView(o, {
        shared: true,
        columns: ['Name', 'Secret__c'],
        conditions: [{ field: 'Secret__c', operator: 'contains', values: ['salary'] }],
      }),
    );
    expect(await names(o, view.id)).toEqual(['r']);
    const seen = (await viewsOf(o, standardA)).views[0]!;
    expect(seen).toMatchObject({ status: 'no_access', columns: ['Name'] });
    expect(JSON.stringify(seen)).not.toMatch(/Secret__c|salary/);
    const refused = await listOf(o, view.id, standardA);
    expect(refused.status).toBe(409);
    expect((refused.body as unknown as ApiErrorBody).code).toBe('LIST_VIEW_NO_ACCESS');
    // Nor can the caller filter by it themselves.
    const own = await createView(
      o,
      { conditions: [{ field: 'Secret__c', operator: 'blank' }] },
      standardA,
    );
    expect(fieldErrors(own.body)).toMatchObject([{ code: 'FIELD_UNKNOWN' }]);
  });
});

describe('tenant isolation', () => {
  it('tenant B cannot read, use, change or delete a shared view of tenant A', async () => {
    const view = await ok(createView('Account', { name: 'A only', shared: true }));
    const path = `/records/Account/list-views/${view.id}`;
    expect((await viewsOf('Account', adminB)).views).toEqual([]);
    expect((await listOf('Account', view.id, adminB)).status).toBe(404);
    expect((await send('PATCH', path, { name: 'x' }, adminB)).status).toBe(404);
    expect((await send('DELETE', path, {}, adminB)).status).toBe(404);
    expect(
      (await send('PUT', '/records/Account/list-views/last', { view: view.id }, adminB)).status,
    ).toBe(404);
    expect((await viewsOf('Account')).views.map((v) => v.name)).toContain('A only');
  });

  it('row-level security hides the rows of other tenants in every new table', async () => {
    await ok(
      createView('Account', {
        name: 'rls',
        conditions: [{ field: 'Name', operator: 'not_blank' }],
      }),
    );
    await send('PUT', '/records/Account/list-views/last', { view: 'mine' });
    const app = createDatabase(env.DATABASE_APP_URL, 1);
    const tables = [
      'list_views',
      'list_view_columns',
      'list_view_filters',
      'user_list_view_state',
    ] as const;
    try {
      for (const table of tables) {
        const count = (tenantId: string) =>
          withTenant(app, tenantId, async (trx) => {
            const rows = await trx.selectFrom(table).select('tenant_id').execute();
            return rows.map((r) => r.tenant_id);
          });
        expect(new Set(await count(A.tenantId))).toEqual(new Set([A.tenantId]));
        expect(await count(B.tenantId)).toEqual([]);
      }
    } finally {
      await app.destroy();
    }
  });
});
