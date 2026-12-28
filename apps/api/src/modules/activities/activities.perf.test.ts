/**
 * Activities performance (Milestone 6-D): an account with 500 contacts among
 * 10,000, 50,000 activities. Run with: npm run test:perf. On CI (CI=true) the
 * limits are 3 times as long.
 */
import { randomUUID } from 'node:crypto';
import type { ActivityListResponse, MyTasksResponse } from '@novacrm/shared';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  loginToken,
  startApi,
} from '../../test/api-harness';

const LIMIT_MS = 300 * (process.env.CI ? 3 : 1);
const CONTACTS = 10_000;
const ACTIVITIES = 50_000;
/** Every 20th contact belongs to the big account. */
const SHARE = 20;
const run = randomUUID().slice(0, 8);
const owner: Kysely<Database> = createDatabase(getEnv().DATABASE_URL, 2);

let api: ApiHarness;
let tokens: { admin: string; standard: string };
let accountId: string;

async function median<T>(path: string, token: string): Promise<{ ms: number; body: T }> {
  const times: number[] = [];
  let body: T | undefined;
  for (let i = 0; i < 8; i++) {
    const start = performance.now();
    const res = await call<T>(api, path, { token });
    if (i > 0) times.push(performance.now() - start);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    body = res.body;
  }
  return { ms: times.sort((a, b) => a - b)[3]!, body: body! };
}

beforeAll(async () => {
  const T = await createTenantFixture(owner, `act-perf-${run}`);
  const account = await owner
    .insertInto('records')
    .values({
      tenant_id: T.tenantId,
      object_id: T.objectIds.get('Account')!,
      name: 'big',
      owner_id: T.admin.id,
      created_by: T.admin.id,
      updated_by: T.admin.id,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  accountId = account.id;
  await sql`
    insert into records (tenant_id, object_id, name, owner_id, created_by, updated_by, data)
    select ${T.tenantId}::uuid, ${T.objectIds.get('Contact')!}::uuid, 'c' || i, u, u, u,
      case when i % ${SHARE}::int = 0 then jsonb_build_object('Account', ${accountId}::text)
           else '{}'::jsonb end
    from generate_series(1, ${CONTACTS}::int) i, (select ${T.admin.id}::uuid as u) x
  `.execute(owner);
  // Spread over the contacts; half completed.
  await sql`
    insert into activities (tenant_id, kind, subject, who_id, assignee_id, created_by, updated_by,
                            due_date, status, priority, completed_at)
    select ${T.tenantId}::uuid, 'task', 't' || i, c.id, u, u, u, current_date + (i % 60 - 30),
      case when i % 2 = 0 then 'completed' else 'not_started' end, 'normal',
      case when i % 2 = 0 then now() - make_interval(mins => i) end
    from generate_series(1, ${ACTIVITIES}::int) i
    join (select id, row_number() over (order by id) as n from records
          where tenant_id = ${T.tenantId}::uuid and object_id = ${T.objectIds.get('Contact')!}::uuid) c
      on c.n = i % ${CONTACTS}::int + 1
    cross join (select ${T.admin.id}::uuid as u) x
  `.execute(owner);
  await sql`analyze records`.execute(owner);
  await sql`analyze activities`.execute(owner);
  api = await startApi();
  tokens = {
    admin: await loginToken(api, T.admin.email),
    standard: await loginToken(api, T.standard.email),
  };
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', '=', `act-perf-${run}`).execute();
  await owner.destroy();
});

it.each(['admin', 'standard'] as const)('account roll-up as %s', async (user) => {
  let total = 0;
  for (const section of ['upcoming', 'past']) {
    const { ms, body } = await median<ActivityListResponse>(
      `/records/Account/${accountId}/activities?section=${section}`,
      tokens[user],
    );
    console.log(`${user} ${section}: ${ms.toFixed(0)} ms (${body.totalCount} activities)`);
    total += body.totalCount;
    expect(body.activities).toHaveLength(10);
    expect(ms).toBeLessThan(LIMIT_MS);
  }
  expect(total).toBe(ACTIVITIES / SHARE);
});

it('自分の ToDo with 25,000 open ToDos', async () => {
  const { ms, body } = await median<MyTasksResponse>('/activities/my-tasks', tokens.admin);
  console.log(`my tasks: ${ms.toFixed(0)} ms (${body.totalCount} open)`);
  expect(body.totalCount).toBe(ACTIVITIES / 2);
  expect(ms).toBeLessThan(LIMIT_MS);
});
