/**
 * Dashboards and the home page (Milestone 6-G): real Nest app + PostgreSQL +
 * Redis. Default dashboard, layout, permissions of each viewer, folders, home
 * choice, cache, deleted reports / fields, tenant isolation.
 * Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import {
  type ApiErrorBody,
  type Dashboard,
  type DashboardComponentResult,
  type DashboardList,
  type RecordDetail,
  type Report,
  type ReportDashboardUsage,
  type ReportSummary,
  tenantToday,
} from '@novacrm/shared';
import type { Redis } from 'ioredis';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import { REDIS } from '../../database/database.tokens';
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
const appDb: Kysely<Database> = createDatabase(env.DATABASE_APP_URL, 1);
const run = randomUUID().slice(0, 8);

let api: ApiHarness;
let redis: Redis;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;
let adminB: string;
let byStage: ReportSummary;
let open: ReportSummary;

const send = <T>(method: string, path: string, body?: unknown, token = adminA) =>
  call<T>(api, path, { method, token, body });
async function ok<T>(result: Promise<{ status: number; body: T }>): Promise<T> {
  const { status, body } = await result;
  if (status >= 300) throw new Error(`${status} ${JSON.stringify(body)}`);
  return body;
}
const code = (body: unknown) => (body as ApiErrorBody).code;
const list = (token = adminA) => ok(send<DashboardList>('GET', '/dashboards', undefined, token));
const get = (id: string, token = adminA) =>
  send<Dashboard>('GET', `/dashboards/${id}`, undefined, token);
const runOne = (id: string, component: string, token = adminA, refresh = false) =>
  send<DashboardComponentResult>(
    'GET',
    `/dashboards/${id}/components/${component}/run?locale=ja${refresh ? '&refresh=1' : ''}`,
    undefined,
    token,
  );
const box = (x = 0, y = 0, w = 4, h = 4) => ({ x, y, w, h });
const part = (reportId: string, extra: Record<string, unknown> = {}) => ({
  type: 'kpi',
  title: 'T',
  reportId,
  ...box(),
  ...extra,
});
const body = (components: unknown[], extra: Record<string, unknown> = {}) => ({
  name: 'D',
  components,
  ...extra,
});
const create = (components: unknown[], extra: Record<string, unknown> = {}, token = adminA) =>
  send<Dashboard>('POST', '/dashboards', body(components, extra), token);
const addOpportunity = (Name: string, StageName: string, Amount: string, CloseDate: string) =>
  ok(
    send<RecordDetail>('POST', '/records/Opportunity', {
      data: { Name, StageName, Amount, CloseDate },
    }),
  );
/** Value of a component: the first summary, else the number of rows. */
const valueOf = ({ result }: DashboardComponentResult) =>
  String(Object.values(result.totals.summaries)[0]?.value ?? result.totals.count);

const inA = <T>(fn: Parameters<typeof withTenant<T>>[2]) => withTenant(owner, A.tenantId, fn);
const setRead = (object: string, can_read: boolean) =>
  inA((trx) =>
    trx
      .updateTable('object_permissions')
      .set({ can_read, can_create: can_read, can_edit: can_read, can_delete: false })
      .where('profile_id', '=', A.profileIds.get('standard_user')!)
      .where('object_id', '=', A.objectIds.get(object)!)
      .execute(),
  );
async function setFls(object: string, field: string, visible: boolean): Promise<void> {
  await inA(async (trx) => {
    const { id } = await trx
      .selectFrom('field_definitions')
      .select('id')
      .where('object_id', '=', A.objectIds.get(object)!)
      .where('api_name', '=', field)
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
/** A home dashboard component by title. */
async function sample(title: string, token = adminA) {
  const { homeId } = await list(token);
  const dashboard = await ok(get(homeId!, token));
  return { dashboard, component: dashboard.components.find((c) => c.title === title)! };
}

beforeAll(async () => {
  A = await createTenantFixture(owner, `dash-${run}-a`);
  B = await createTenantFixture(owner, `dash-${run}-b`);
  api = await startApi();
  redis = api.app.get<Redis>(REDIS);
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);
  const today = tenantToday();
  await addOpportunity('a', 'Prospecting', '100', today);
  await addOpportunity('b', 'Proposal', '200', today);
  await addOpportunity('c', 'ClosedWon', '1000', today);
  await addOpportunity('d', 'ClosedWon', '5000', '2001-01-01');
  await addOpportunity('e', 'ClosedLost', '9000', today);
  for (const [Name, Status] of [
    ['x', 'New'],
    ['y', 'Working'],
  ]) {
    await ok(send('POST', '/records/Lead', { data: { Name, Company: 'C', Status } }));
  }
  const reports = await ok(send<ReportSummary[]>('GET', '/reports'));
  byStage = reports.find((r) => r.name === 'フェーズ別 商談')!;
  open = reports.find((r) => r.name === 'オープン商談')!;
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `dash-${run}-%`).execute();
  await owner.destroy();
  await appDb.destroy();
});

describe('default dashboard', () => {
  it('every tenant has one, with the numbers of the prototype', async () => {
    const { dashboards, chosenId, homeId } = await list(standardA);
    expect(chosenId).toBeNull();
    expect(dashboards.find((d) => d.id === homeId)).toMatchObject({
      name: '営業ダッシュボード',
      folder: 'public',
      isDefault: true,
      editable: false,
      ownerName: null,
    });
    const { components } = await ok(get(homeId!, standardA));
    const values: Record<string, string | null> = {};
    for (const c of components) {
      expect(c.status).toBe('ok');
      values[c.title] = valueOf(await ok(runOne(homeId!, c.id, standardA)));
    }
    expect(values).toEqual({
      オープン商談額: '300',
      // Only the fiscal year of today, not the 5,000 of 2001.
      '成約額（今年度）': '1000',
      オープン商談数: '2',
      新規リード: '1',
      フェーズ別パイプライン: '15300',
    });
  });

  it('follows the fiscal year setting', async () => {
    const { dashboard, component } = await sample('成約額（今年度）');
    const today = tenantToday();
    const [year, month] = today.split('-').map(Number) as [number, number];
    // The first day of this month; a year that starts next month ends before it.
    const next = (month % 12) + 1;
    const lastYear = await addOpportunity(
      'prev',
      'ClosedWon',
      '70',
      `${year - 1}-${String(next).padStart(2, '0')}-01`,
    );
    const before = Number(valueOf(await ok(runOne(dashboard.id, component.id))));
    await ok(send('PUT', '/tenant-settings', { fiscalYearStartMonth: next }));
    // Without 「更新」: another fiscal year is never answered from the cache.
    const after = Number(valueOf(await ok(runOne(dashboard.id, component.id))));
    await ok(send('PUT', '/tenant-settings', { fiscalYearStartMonth: month }));
    const thisMonth = Number(valueOf(await ok(runOne(dashboard.id, component.id))));
    expect([after, thisMonth]).toEqual([month === 12 ? 1000 : 1070, 1000]);
    expect(before).toBeGreaterThanOrEqual(1000);
    await ok(send('PUT', '/tenant-settings', { fiscalYearStartMonth: 4 }));
    await ok(send('DELETE', `/records/Opportunity/${lastYear.id}`));
  });

  it('cannot be deleted or made private; another default can be chosen first', async () => {
    const { homeId } = await list();
    const refused = await send('DELETE', `/dashboards/${homeId}`);
    expect([refused.status, code(refused.body)]).toEqual([409, 'DASHBOARD_IS_DEFAULT']);
    expect((refused.body as unknown as ApiErrorBody).message).toEqual({
      ja: expect.stringContaining('先に別のダッシュボードをデフォルトに設定'),
      en: expect.stringContaining('Set another dashboard as the default first'),
    });
    const other = await ok(create([part(open.id)], { folder: 'public', name: '別' }));
    const makePrivate = body([part(open.id)], { folder: 'private' });
    await ok(send('PUT', '/dashboards/default', { dashboardId: other.id }));
    const priv = await send('PUT', `/dashboards/${other.id}`, makePrivate);
    expect([priv.status, code(priv.body)]).toEqual([409, 'DASHBOARD_IS_DEFAULT']);
    expect((await list(standardA)).homeId).toBe(other.id);

    await ok(send('PUT', '/dashboards/default', { dashboardId: homeId! }));
    expect((await send('DELETE', `/dashboards/${other.id}`)).status).toBe(204);
    // The database refuses too.
    await expect(
      inA((trx) => trx.deleteFrom('dashboards').where('id', '=', homeId!).execute()),
    ).rejects.toThrow(/foreign key/);
  });

  it('is set by admins only, and must be public', async () => {
    const mine = await ok(create([part(open.id)]));
    const priv = await send('PUT', '/dashboards/default', { dashboardId: mine.id });
    expect([priv.status, code(priv.body)]).toEqual([409, 'DASHBOARD_DEFAULT_NOT_PUBLIC']);
    const { homeId } = await list();
    const byUser = await send('PUT', '/dashboards/default', { dashboardId: homeId }, standardA);
    expect(byUser.status).toBe(403);
  });
});

describe('layout', () => {
  it('saves places, sizes and titles; components keep their ids', async () => {
    const created = await ok(
      create([
        part(open.id, { title: '件数', titleEn: 'Count' }),
        part(byStage.id, { type: 'bar', measure: 'sum:Amount', ...box(4, 0, 8, 5) }),
        part(open.id, { type: 'table', ...box(0, 5, 12, 6) }),
      ]),
    );
    const [count, bar, table] = created.components as [
      Dashboard['components'][number],
      Dashboard['components'][number],
      Dashboard['components'][number],
    ];
    expect(bar).toMatchObject({ measure: 'sum:Amount', ...box(4, 0, 8, 5), status: 'ok' });
    const input = ({ id, type, title, titleEn, measure }: typeof bar, place: object) => ({
      id,
      type,
      title,
      titleEn,
      measure,
      reportId: type === 'bar' ? byStage.id : open.id,
      ...place,
    });
    await ok(
      send(
        'PUT',
        `/dashboards/${created.id}`,
        body([
          input(bar, box(0, 0, 6, 6)),
          input(count, box(6, 0, 6, 2)),
          part(open.id, { title: '新', ...box(6, 2, 6, 4) }),
        ]),
      ),
    );
    const { components } = await ok(get(created.id));
    expect(components.map(({ title, x, y, w, h }) => [title, x, y, w, h])).toEqual([
      ['T', 0, 0, 6, 6],
      ['件数', 6, 0, 6, 2],
      ['新', 6, 2, 6, 4],
    ]);
    expect(components.slice(0, 2).map((c) => c.id)).toEqual([bar.id, count.id]);
    expect(components.some((c) => c.id === table.id)).toBe(false);
  });

  it('refuses overlaps, wrong sizes, more than 12 and none', async () => {
    const errors = async (components: unknown[]) => {
      const res = await create(components);
      expect(res.status).toBe(400);
      return fieldErrors(res.body).map((e) => [e.path, e.code]);
    };
    expect(await errors([part(open.id), part(open.id, box(3, 3))])).toEqual([
      ['components.1.x', 'DASHBOARD_COMPONENTS_OVERLAP'],
    ]);
    expect(await errors([part(open.id, box(9, 0, 4, 4))])).toEqual([
      ['components.0.w', 'FIELD_INVALID'],
    ]);
    expect(await errors([part(byStage.id, { type: 'bar', ...box(0, 0, 4, 2) })])).toEqual([
      ['components.0.h', 'FIELD_INVALID'],
    ]);
    const many = Array.from({ length: 13 }, (_, i) => part(open.id, box(0, i * 4)));
    expect((await create(many)).status).toBe(400);
    expect((await create(many.slice(0, 12))).status).toBe(201);
    expect((await create([])).status).toBe(400);
  });

  it('checks the report and its number', async () => {
    const errors = async (component: unknown) => fieldErrors((await create([component])).body);
    expect(await errors(part(randomUUID()))).toMatchObject([
      { path: 'components.0.reportId', code: 'FIELD_UNKNOWN' },
    ]);
    expect(await errors(part(open.id, { measure: 'sum:Name' }))).toMatchObject([
      { path: 'components.0.measure', code: 'FIELD_INVALID' },
    ]);
    expect(await errors(part(open.id, { type: 'donut' }))).toMatchObject([
      { path: 'components.0.reportId', code: 'DASHBOARD_REPORT_NOT_GROUPED' },
    ]);
  });

  it('results by type: rows only for tables, the chart of the component', async () => {
    const d = await ok(
      create([
        part(open.id, { type: 'table' }),
        part(byStage.id, { type: 'donut', ...box(4) }),
        part(byStage.id, { type: 'kpi', measure: 'max:Amount', ...box(8) }),
      ]),
    );
    const [table, donut, kpi] = await Promise.all(
      d.components.map(async (c) => (await ok(runOne(d.id, c.id))).result),
    );
    expect(table).toMatchObject({ chart: null, rowCount: 2 });
    expect(table!.rows).toHaveLength(2);
    expect(donut).toMatchObject({ chart: { type: 'donut', measure: 'count' }, rows: [] });
    expect(donut!.groups.length).toBeGreaterThan(2);
    expect(kpi!.totals.summaries['max:Amount']?.value).toBe('9000');
  });
});

describe('folders', () => {
  it('a private dashboard is only for its owner; public ones are changed by admins', async () => {
    const mine = await ok(create([part(open.id)], {}, standardA));
    expect(mine).toMatchObject({ folder: 'private', editable: true });
    expect((await list(adminA)).dashboards.some((d) => d.id === mine.id)).toBe(false);
    expect((await get(mine.id, adminA)).status).toBe(404);
    expect((await runOne(mine.id, mine.components[0]!.id, adminA)).status).toBe(404);
    expect((await send('DELETE', `/dashboards/${mine.id}`)).status).toBe(404);

    expect((await create([part(open.id)], { folder: 'public' }, standardA)).status).toBe(403);
    const { homeId } = await list();
    for (const method of ['PUT', 'DELETE']) {
      const res = await send(method, `/dashboards/${homeId}`, body([part(open.id)]), standardA);
      expect(res.status).toBe(403);
    }
  });

  it('a public dashboard may only use public reports', async () => {
    const report = await ok(
      send<Report>('POST', '/reports', {
        name: 'private',
        objectApiName: 'Account',
        format: 'tabular',
        columns: ['Name'],
      }),
    );
    const res = await create([part(report.id)], { folder: 'public' });
    expect(fieldErrors(res.body)).toMatchObject([
      { path: 'components.0.reportId', code: 'DASHBOARD_REPORT_NOT_PUBLIC' },
    ]);
    expect((await create([part(report.id)])).status).toBe(201);
    // Somebody else's private report is unknown.
    const other = await create([part(report.id)], {}, standardA);
    expect(fieldErrors(other.body)).toMatchObject([{ code: 'FIELD_UNKNOWN' }]);
  });
});

describe('home choice', () => {
  it('is per user; the default again when it is reset, deleted or made private', async () => {
    const { homeId } = await list();
    const other = await ok(create([part(open.id)], { folder: 'public', name: '選択' }));
    const choose = (dashboardId: string | null, token = standardA) =>
      send<DashboardList>('PUT', '/dashboards/home', { dashboardId }, token);
    expect(await ok(choose(other.id))).toMatchObject({ chosenId: other.id, homeId: other.id });
    expect((await list(adminA)).homeId).toBe(homeId);
    expect(await ok(choose(null))).toMatchObject({ chosenId: null, homeId });

    await ok(choose(other.id));
    await ok(send('PUT', `/dashboards/${other.id}`, body([part(open.id)], { folder: 'private' })));
    expect(await list(standardA)).toMatchObject({ chosenId: null, homeId });
    await ok(send('PUT', `/dashboards/${other.id}`, body([part(open.id)], { folder: 'public' })));
    expect((await list(standardA)).homeId).toBe(other.id);
    expect((await send('DELETE', `/dashboards/${other.id}`)).status).toBe(204);
    expect(await list(standardA)).toMatchObject({ chosenId: null, homeId });
    expect((await choose(randomUUID())).status).toBe(404);
  });
});

describe('permissions of the viewer', () => {
  it('an object the viewer cannot read: only its components are blocked', async () => {
    const { dashboard, component } = await sample('新規リード');
    await setRead('Lead', false);
    try {
      const seen = await ok(get(dashboard.id, standardA));
      expect(seen.components.filter((c) => c.status !== 'ok').map((c) => c.title)).toEqual([
        '新規リード',
      ]);
      expect(seen.components.find((c) => c.id === component.id)!.report).toBeNull();
      const refused = await runOne(dashboard.id, component.id, standardA);
      expect([refused.status, code(refused.body)]).toEqual([409, 'REPORT_NO_ACCESS']);
      // The admin still sees it.
      expect((await runOne(dashboard.id, component.id, adminA)).status).toBe(200);
    } finally {
      await setRead('Lead', true);
    }
  });

  it('a number field hidden by FLS: no amount, but the count is shown', async () => {
    const { dashboard, component } = await sample('オープン商談額');
    const count = dashboard.components.find((c) => c.title === 'オープン商談数')!;
    await setFls('Opportunity', 'Amount', false);
    try {
      const res = await runOne(dashboard.id, component.id, standardA);
      expect([res.status, code(res.body)]).toEqual([409, 'REPORT_NO_ACCESS']);
      const { result } = await ok(runOne(dashboard.id, count.id, standardA));
      expect(result.totals).toMatchObject({ count: 2, summaries: {} });
      expect(JSON.stringify(result)).not.toContain('300');
    } finally {
      await setFls('Opportunity', 'Amount', true);
    }
  });
});

describe('cache', () => {
  it('5 minutes per user; 「更新」 runs again and renews it', async () => {
    const { dashboard, component } = await sample('オープン商談数');
    const get = (token = adminA, refresh = false) =>
      ok(runOne(dashboard.id, component.id, token, refresh));
    const first = await get(adminA, true);
    const user = await get(standardA, true);
    const record = await addOpportunity('new', 'Prospecting', '1', tenantToday());
    expect(await get()).toEqual(first);
    const refreshed = await get(adminA, true);
    expect(valueOf(refreshed)).toBe(String(Number(valueOf(first)) + 1));
    expect(refreshed.ranAt > first.ranAt).toBe(true);
    expect(await get()).toEqual(refreshed);
    // Another user's cache is not touched, nor used.
    expect(await get(standardA)).toEqual(user);

    const ttl = await redis.ttl(cacheKey(A.admin.id));
    expect(ttl).toBeGreaterThan(280);
    expect(ttl).toBeLessThanOrEqual(300);
    await ok(send('DELETE', `/records/Opportunity/${record.id}`));
  });

  it('an entry older than 5 minutes is not used', async () => {
    const { dashboard, component } = await sample('オープン商談数');
    await ok(runOne(dashboard.id, component.id, adminA, true));
    const field = `${component.id}:ja`;
    const entry = JSON.parse((await redis.hget(cacheKey(A.admin.id), field))!) as object;
    const ranAt = new Date(Date.now() - 301_000).toISOString();
    await redis.hset(cacheKey(A.admin.id), field, JSON.stringify({ ...entry, ranAt }));
    expect((await ok(runOne(dashboard.id, component.id))).ranAt > ranAt).toBe(true);
  });

  it('changed permissions delete the whole cache of the user', async () => {
    const { dashboard, component } = await sample('オープン商談数');
    const lead = dashboard.components.find((c) => c.title === '新規リード')!;
    const table = await ok(create([part(open.id, { type: 'table' })], {}, standardA));
    const tableId = table.components[0]!.id;
    const cells = async () =>
      Object.keys((await ok(runOne(table.id, tableId, standardA))).result.rows[0]!.cells);
    expect(await cells()).toContain('Amount');
    await ok(runOne(dashboard.id, lead.id, standardA));
    expect(await redis.hlen(cacheKey(A.standard.id))).toBeGreaterThan(1);

    await setFls('Opportunity', 'Amount', false);
    try {
      // Any component notices it, and nothing older is left.
      await ok(runOne(dashboard.id, component.id, standardA));
      expect(await redis.hkeys(cacheKey(A.standard.id))).toEqual([`${component.id}:ja`]);
      expect(await cells()).not.toContain('Amount');
    } finally {
      await setFls('Opportunity', 'Amount', true);
    }
    expect(await cells()).toContain('Amount');
  });

  it('decrypted values are never stored', async () => {
    await ok(
      send('POST', '/metadata/objects/Account/fields', {
        apiName: 'Secret',
        labelJa: '秘密',
        labelEn: 'Secret',
        type: 'encrypted_text',
        settings: { length: 20, mask_type: 'all', mask_char: '*' },
      }),
    );
    await ok(send('POST', '/records/Account', { data: { Name: 'S', Secret__c: `clear-${run}` } }));
    const report = await ok(
      send<Report>('POST', '/reports', {
        name: 'secret',
        objectApiName: 'Account',
        format: 'tabular',
        columns: ['Name', 'Secret__c'],
      }),
    );
    const d = await ok(create([part(report.id, { type: 'table' })]));
    const id = d.components[0]!.id;
    const { result } = await ok(runOne(d.id, id));
    expect(JSON.stringify(result)).toContain(`clear-${run}`);
    expect(await redis.hexists(cacheKey(A.admin.id), `${id}:ja`)).toBe(0);
  });
});
const cacheKey = (userId: string) => `${env.BULLMQ_PREFIX}:dashboard:${A.tenantId}:${userId}`;

describe('deleted reports and fields', () => {
  it('the component needs fixing, the others still work', async () => {
    const field = await ok(
      send<{ apiName: string }>('POST', '/metadata/objects/Account/fields', {
        apiName: 'Points',
        labelJa: '点数',
        labelEn: 'Points',
        type: 'number',
        settings: { length: 5, decimal_places: 0 },
      }),
    );
    const report = await ok(
      send<Report>('POST', '/reports', {
        name: 'gone',
        objectApiName: 'Account',
        format: 'tabular',
        columns: ['Name'],
      }),
    );
    const d = await ok(
      create([
        part(report.id, { measure: `sum:${field.apiName}` }),
        part(report.id, { ...box(4) }),
        part(open.id, { ...box(8) }),
      ]),
    );
    const statuses = async () => (await ok(get(d.id))).components.map((c) => c.status);
    expect(await statuses()).toEqual(['ok', 'ok', 'ok']);
    await ok(send('DELETE', `/metadata/objects/Account/fields/${field.apiName}`));
    expect(await statuses()).toEqual(['needs_fix', 'ok', 'ok']);

    const usage = await ok(send<ReportDashboardUsage>('GET', `/reports/${report.id}/dashboards`));
    expect(usage).toEqual({ count: 1, dashboards: [{ id: d.id, name: 'D', nameEn: null }] });
    await ok(send('DELETE', `/reports/${report.id}`));
    expect(await statuses()).toEqual(['needs_fix', 'needs_fix', 'ok']);
    const refused = await runOne(d.id, d.components[1]!.id);
    expect([refused.status, code(refused.body)]).toEqual([409, 'REPORT_NEEDS_FIX']);
  });
});

describe('tenant isolation', () => {
  it('another tenant sees, uses and changes nothing', async () => {
    const { dashboard, component } = await sample('オープン商談数');
    expect((await list(adminB)).dashboards.some((d) => d.id === dashboard.id)).toBe(false);
    const requests: [string, string, unknown?][] = [
      ['GET', `/dashboards/${dashboard.id}`],
      ['GET', `/dashboards/${dashboard.id}/components/${component.id}/run`],
      ['PUT', `/dashboards/${dashboard.id}`, body([part(open.id)])],
      ['DELETE', `/dashboards/${dashboard.id}`],
      ['PUT', '/dashboards/home', { dashboardId: dashboard.id }],
      ['PUT', '/dashboards/default', { dashboardId: dashboard.id }],
      ['GET', `/reports/${open.id}/dashboards`],
    ];
    for (const [method, path, data] of requests) {
      expect((await send(method, path, data, adminB)).status, `${method} ${path}`).toBe(404);
    }
    const res = await create([part(open.id)], {}, adminB);
    expect(fieldErrors(res.body)).toMatchObject([{ code: 'FIELD_UNKNOWN' }]);
    // B's own default has B's data only: no opportunities.
    const own = await sample('オープン商談数', adminB);
    expect(valueOf(await ok(runOne(own.dashboard.id, own.component.id, adminB)))).toBe('0');
  });

  it('RLS: the app role reads and writes only its own tenant', async () => {
    for (const table of ['dashboards', 'dashboard_components'] as const) {
      const rows = await withTenant(appDb, B.tenantId, (trx) =>
        trx.selectFrom(table).select('tenant_id').execute(),
      );
      expect(new Set(rows.map((r) => r.tenant_id))).toEqual(new Set([B.tenantId]));
    }
    await expect(
      withTenant(appDb, B.tenantId, (trx) =>
        trx
          .insertInto('user_home_settings')
          .values({
            tenant_id: A.tenantId,
            user_id: A.admin.id,
            dashboard_id: randomUUID(),
          })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});
