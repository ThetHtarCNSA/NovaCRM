/**
 * Report performance (Milestone 6-F): 50,000 opportunities of 2,000 accounts,
 * next to 20,000 of another tenant. Run with: npm run test:perf. On CI
 * (CI=true) the limits are 3 times as long. When it fails, look at the query
 * plan (EXPLAIN ANALYZE) and the indexes before changing the limit.
 */
import { randomUUID } from 'node:crypto';
import type { ReportResult } from '@novacrm/shared';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  loginToken,
  startApi,
  type TenantFixture,
} from '../../test/api-harness';

const LIMIT_MS = 2_000 * (process.env.CI ? 3 : 1);
const ROWS = 50_000;
const run = randomUUID().slice(0, 8);
const owner: Kysely<Database> = createDatabase(getEnv().DATABASE_URL, 2);

let api: ApiHarness;
let token: string;

async function fill(tenant: TenantFixture, rows: number): Promise<void> {
  const keys = (object: string) =>
    sql`${tenant.tenantId}::uuid, ${tenant.objectIds.get(object)!}::uuid`;
  const user = sql`${tenant.admin.id}::uuid, ${tenant.admin.id}::uuid, ${tenant.admin.id}::uuid`;
  await sql`
    insert into records (tenant_id, object_id, name, data, owner_id, created_by, updated_by)
    select ${keys('Account')}, '会社' || i,
      jsonb_build_object('Industry', (array['IT', 'Retail', 'Finance'])[1 + i % 3]), ${user}
    from generate_series(1, 2000) i
  `.execute(owner);
  await sql`
    insert into records (tenant_id, object_id, name, data, owner_id, created_by, updated_by)
    select ${keys('Opportunity')}, '商談' || i,
      jsonb_build_object(
        'Account', a.id::text,
        'StageName', (array['Prospecting', 'Proposal', 'Negotiation', 'ClosedWon'])[1 + i % 4],
        'Amount', ((i * 7919) % 10000000)::text,
        'CloseDate', (date '2025-01-01' + i % 900)::text
      ), ${user}
    from generate_series(1, ${rows}::int) i
    join (
      select id, row_number() over (order by id) as n from records
      where object_id = ${tenant.objectIds.get('Account')!}::uuid
    ) a on a.n = 1 + i % 1900
  `.execute(owner);
}

beforeAll(async () => {
  const A = await createTenantFixture(owner, `reports-perf-${run}-a`);
  const B = await createTenantFixture(owner, `reports-perf-${run}-b`);
  await fill(A, ROWS);
  await fill(B, 20_000);
  await sql`analyze records`.execute(owner);
  api = await startApi();
  token = await loginToken(api, A.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `reports-perf-${run}-%`).execute();
  // The next suite must not read over 70,000 dead rows (its analyze cancels the autovacuum).
  await sql`vacuum analyze records, record_search`.execute(owner);
  await owner.destroy();
});

const summary = {
  objectApiName: 'Opportunity',
  format: 'summary',
  columns: ['Name', 'Account', 'StageName', 'Amount', 'CloseDate', 'OwnerId'],
  summaries: [
    { field: 'Amount', fn: 'sum' },
    { field: 'Amount', fn: 'avg' },
  ],
  chart: { type: 'bar', measure: 'sum:Amount' },
};
const withParent = { ...summary, relationship: 'Account' };

describe(`${ROWS} rows (limit ${LIMIT_MS} ms)`, () => {
  it.each([
    ['tabular', { ...summary, format: 'tabular', chart: null }, ROWS],
    ['by stage', { ...summary, groupings: [{ field: 'StageName' }] }, ROWS],
    [
      'by stage and month',
      {
        ...summary,
        groupings: [{ field: 'StageName' }, { field: 'CloseDate', dateUnit: 'month' }],
      },
      ROWS,
    ],
    ['by account (1,900 groups)', { ...summary, groupings: [{ field: 'Account' }] }, ROWS],
    [
      'with the parent, by industry',
      { ...withParent, groupings: [{ field: 'parent.Industry' }] },
      ROWS,
    ],
    [
      'every account, by industry and stage',
      {
        ...withParent,
        join: 'left',
        groupings: [{ field: 'parent.Industry' }, { field: 'StageName' }],
      },
      ROWS + 100,
    ],
    [
      'accounts without opportunities',
      {
        ...withParent,
        join: 'left',
        groupings: [{ field: 'parent.Industry' }],
        conditions: [{ field: '@childCount', operator: 'eq', values: ['0'] }],
      },
      100,
    ],
    [
      'filtered, ordered by a lookup',
      {
        ...summary,
        groupings: [{ field: 'StageName' }],
        conditions: [
          { field: 'CloseDate', operator: 'gte', values: ['2025-04-01'] },
          { field: 'Name', operator: 'contains', values: ['商談'] },
        ],
        sort: { field: 'Account', dir: 'asc' },
      },
      null,
    ],
    [
      'filtered by a lookup',
      {
        ...summary,
        groupings: [{ field: 'StageName' }],
        conditions: [{ field: 'Account', operator: 'contains', values: ['会社1'] }],
      },
      null,
    ],
  ])('%s', async (what, body, rowCount) => {
    const times: number[] = [];
    for (let i = 0; i < 4; i++) {
      const start = performance.now();
      const res = await call<ReportResult>(api, '/reports/run', { method: 'POST', token, body });
      if (i > 0) times.push(performance.now() - start);
      expect(res.status, JSON.stringify(res.body).slice(0, 500)).toBe(200);
      if (rowCount !== null) expect(res.body.rowCount).toBe(rowCount);
    }
    const median = times.sort((a, b) => a - b)[1]!;
    console.log(`report ${what}: ${Math.round(median)} ms`);
    expect(median).toBeLessThan(LIMIT_MS);
  });
});
