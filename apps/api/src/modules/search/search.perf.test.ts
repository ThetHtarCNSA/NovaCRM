/**
 * Global search performance (Milestone 6-C): 10,000 records of one object,
 * next to 10,000 of another tenant. Run with: npm run test:perf. On CI
 * (CI=true) the limits are 3 times as long.
 */
import { randomUUID } from 'node:crypto';
import type { RecordListResponse, SearchResponse, SearchSuggestResponse } from '@novacrm/shared';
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

const LIMIT_MS = 300 * (process.env.CI ? 3 : 1);
const RECORDS = 10_000;
const run = randomUUID().slice(0, 8);
const owner: Kysely<Database> = createDatabase(getEnv().DATABASE_URL, 2);

let api: ApiHarness;
let token: string;

/** Accounts: 「株式会社」 in every name, 「さくら商事」 in 1 of 1,000. */
async function fill(tenant: TenantFixture): Promise<void> {
  await sql`
    insert into records (tenant_id, object_id, name, owner_id, created_by, updated_by, data)
    select ${tenant.tenantId}::uuid, ${tenant.objectIds.get('Account')!}::uuid,
      '株式会社' || case when i % 1000 = 0 then 'さくら商事' else 'テスト工業' end || i,
      u.id, u.id, u.id,
      jsonb_build_object(
        'Phone', '03-' || lpad((i % 10000)::text, 4, '0') || '-' || lpad((i * 7 % 10000)::text, 4, '0'),
        'Website', 'https://company' || i || '.example.jp',
        'Industry', case when i % 2 = 0 then 'IT' else 'Retail' end
      )
    from generate_series(1, ${RECORDS}::int) i, users u
    where u.id = ${tenant.admin.id}::uuid
  `.execute(owner);
}

/** Median time of 7 calls, after a warm-up. */
async function median(path: string): Promise<number> {
  const times: number[] = [];
  for (let i = 0; i < 8; i++) {
    const start = performance.now();
    const res = await call(api, path, { token });
    if (i > 0) times.push(performance.now() - start);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  return times.sort((a, b) => a - b)[3]!;
}

beforeAll(async () => {
  const A = await createTenantFixture(owner, `search-perf-${run}-a`);
  const B = await createTenantFixture(owner, `search-perf-${run}-b`);
  await fill(A);
  await fill(B);
  await sql`analyze records`.execute(owner);
  await sql`analyze record_search`.execute(owner);
  api = await startApi();
  token = await loginToken(api, A.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `search-perf-${run}-%`).execute();
  await owner.destroy();
});

describe(`search with ${RECORDS} records (limit ${LIMIT_MS} ms)`, () => {
  it.each([
    ['1 character', '桜', 0],
    ['2 characters', '商事', 10],
    ['3 characters', 'さくら', 10],
    ['katakana, half width', 'ｻｸﾗ', 10],
    ['in every record', '株式会社', 10],
    ['two words', 'さくら 5000', 1],
    ['phone', '03-5000', 1],
    ['no match', '存在しない会社', 0],
  ])('%s: 「%s」', async (_what, q, hits) => {
    const path = `q=${encodeURIComponent(q)}`;
    const results = (await call<SearchResponse>(api, `/search?${path}`, { token })).body;
    expect(results.sections[0]?.hits.length ?? 0).toBe(hits);
    const suggested = (await call<SearchSuggestResponse>(api, `/search/suggest?${path}`, { token }))
      .body;
    expect(suggested.groups[0]?.hits.length ?? 0).toBe(Math.min(hits, 8));

    const [page, dropdown] = [
      await median(`/search?${path}`),
      await median(`/search/suggest?${path}`),
    ];
    console.log(`「${q}」 results ${page.toFixed(0)} ms, dropdown ${dropdown.toFixed(0)} ms`);
    expect(page).toBeLessThan(LIMIT_MS);
    expect(dropdown).toBeLessThan(LIMIT_MS);
  });

  it('list view search', async () => {
    const path = `/records/Account?q=${encodeURIComponent('ｻｸﾗ')}`;
    expect((await call<RecordListResponse>(api, path, { token })).body.totalCount).toBe(10);
    const ms = await median(path);
    console.log(`list view search: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(LIMIT_MS);
  });
});
