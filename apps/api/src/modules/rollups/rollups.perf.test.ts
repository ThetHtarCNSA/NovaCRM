/**
 * Roll-up performance (Milestone 5-B): one master with 1,000 details, and
 * 1,000 masters. Run with: npm run test:perf (not part of npm test / test:db).
 * Limits are for a developer PC; CI machines are slower, so on CI (CI=true)
 * every limit is 3 times as long.
 */
import type { ObjectDetail } from '@novacrm/shared';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call } from '../../test/api-harness';
import { type RollUpFixture, startRollUpFixture } from './rollup-test-fixture';

const SLACK = process.env.CI ? 3 : 1;
const DETAILS = 1_000;
const MASTERS = 1_000;

/** Limits in milliseconds (before SLACK). */
const LIMITS = {
  /** One detail create / update / delete, with 1,000 siblings, through the API. */
  detailWrite: 250,
  /** Background recalculation of one master with 1,000 details. */
  recalcOneMaster: 3_000,
  /** Background recalculation of 1,000 masters with 2 details each. */
  recalcManyMasters: 8_000,
  /** Deleting the master with its 1,000 details (cascade). */
  cascadeDelete: 5_000,
};

let fx: RollUpFixture;
let Master: ObjectDetail;
let Detail: ObjectDetail;

const limit = (ms: number) => ms * SLACK;
async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; result: T }> {
  const start = performance.now();
  const result = await fn();
  return { ms: performance.now() - start, result };
}

/** Inserts details straight into the table (fast); roll-ups are recalculated afterwards. */
async function bulkDetails(masterIds: string[], perMaster: number): Promise<void> {
  const rows = masterIds.flatMap((masterId) =>
    Array.from({ length: perMaster }, (_, i) => ({
      tenant_id: fx.tenant.tenantId,
      object_id: Detail.id,
      name: `D${i}`,
      owner_id: fx.tenant.admin.id,
      created_by: fx.tenant.admin.id,
      updated_by: fx.tenant.admin.id,
      data: JSON.stringify({ Master__c: masterId, Amount__c: String((i % 100) + 1) }),
    })),
  );
  for (let i = 0; i < rows.length; i += 1_000) {
    await fx.owner
      .insertInto('records')
      .values(rows.slice(i, i + 1_000))
      .execute();
  }
}

async function bulkMasters(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1_000) {
    const rows = await fx.owner
      .insertInto('records')
      .values(
        Array.from({ length: Math.min(1_000, count - i) }, (_, n) => ({
          tenant_id: fx.tenant.tenantId,
          object_id: Master.id,
          name: `M${i + n}`,
          owner_id: fx.tenant.admin.id,
          created_by: fx.tenant.admin.id,
          updated_by: fx.tenant.admin.id,
          data: '{}',
        })),
      )
      .returning('id')
      .execute();
    ids.push(...rows.map((r) => r.id));
  }
  return ids;
}

async function recalculate(field: string): Promise<number> {
  const { ms } = await timed(async () => {
    const res = await call(
      fx.api,
      `/metadata/objects/${Master.apiName}/fields/${field}/recalculate`,
      {
        method: 'POST',
        token: fx.admin,
      },
    );
    expect(res.status).toBe(202);
    await fx.waitReady(Master.apiName, field, 120_000);
  });
  return ms;
}

beforeAll(async () => {
  fx = await startRollUpFixture('rollup-perf');
  Master = await fx.createObject('PerfMaster');
  Detail = await fx.createObject('PerfDetail');
  await fx.addField(Detail.apiName, {
    apiName: 'Master',
    type: 'master_detail',
    settings: { related_object_id: Master.id },
  });
  await fx.addField(Detail.apiName, { apiName: 'Amount', type: 'currency' });
  for (const [apiName, settings] of [
    ['Cnt', { function: 'COUNT' }],
    ['Total', { function: 'SUM', field_to_aggregate: 'Amount__c' }],
    ['Low', { function: 'MIN', field_to_aggregate: 'Amount__c' }],
    ['High', { function: 'MAX', field_to_aggregate: 'Amount__c' }],
  ] as const) {
    await fx.addField(Master.apiName, {
      apiName,
      type: 'roll_up_summary',
      settings: { summarized_object_id: Detail.id, ...settings },
    });
    await fx.waitReady(Master.apiName, `${apiName}__c`);
  }
}, 120_000);

afterAll(async () => {
  await fx?.close();
});

describe(`roll-up performance (limits ×${SLACK})`, () => {
  let masterId: string;

  it(`one master with ${DETAILS} details: full recalculation`, async () => {
    const master = await fx.created(Master.apiName, { Name: 'Big' });
    masterId = master.id;
    await bulkDetails([masterId], DETAILS);
    await sql`analyze records`.execute(fx.owner);

    const ms = await recalculate('Total__c');
    console.log(`recalculate 1 master × ${DETAILS} details: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(limit(LIMITS.recalcOneMaster));
    for (const f of ['Cnt__c', 'Low__c', 'High__c']) await recalculate(f);

    const r = await fx.get(Master.apiName, masterId);
    expect(r.fields.Cnt__c?.value).toBe(String(DETAILS));
    expect(r.fields.Total__c?.value).toBe(String((DETAILS / 100) * 5050));
    expect(r.fields.Low__c?.value).toBe('1');
    expect(r.fields.High__c?.value).toBe('100');
  });

  it(`detail create / update / delete next to ${DETAILS} siblings`, async () => {
    const times: number[] = [];
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      const { ms, result } = await timed(() =>
        fx.created(Detail.apiName, { Name: `New${i}`, Master__c: masterId, Amount__c: 1000 }),
      );
      times.push(ms);
      ids.push(result.id);
    }
    for (const id of ids.slice(0, 5)) {
      times.push((await timed(() => fx.update(Detail.apiName, id, { Amount__c: 2000 }))).ms);
    }
    for (const id of ids.slice(5)) {
      times.push((await timed(() => fx.remove(Detail.apiName, id))).ms);
    }
    const sorted = [...times].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    console.log(
      `detail write with roll-ups: median ${median.toFixed(0)} ms, max ${sorted.at(-1)!.toFixed(0)} ms`,
    );
    expect(median).toBeLessThan(limit(LIMITS.detailWrite));

    const r = await fx.get(Master.apiName, masterId);
    expect(r.fields.Cnt__c?.value).toBe(String(DETAILS + 5));
    expect(r.fields.Total__c?.value).toBe(String((DETAILS / 100) * 5050 + 5 * 2000));
    expect(r.fields.High__c?.value).toBe('2000');
  });

  it(`${MASTERS} masters with 2 details each: full recalculation`, async () => {
    const ids = await bulkMasters(MASTERS);
    await bulkDetails(ids, 2);
    await sql`analyze records`.execute(fx.owner);

    const ms = await recalculate('Total__c');
    console.log(`recalculate ${MASTERS} masters × 2 details: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(limit(LIMITS.recalcManyMasters));
    const sample = await fx.get(Master.apiName, ids[MASTERS - 1]!);
    expect(sample.fields.Total__c?.value).toBe('3'); // 1 + 2
  });

  it(`deleting the master with ${DETAILS} details (cascade)`, async () => {
    const { ms, result } = await timed(() => fx.remove(Master.apiName, masterId));
    console.log(`cascade delete of ${result.deletedCount} records: ${ms.toFixed(0)} ms`);
    expect(result.deletedCount).toBe(DETAILS + 6);
    expect(ms).toBeLessThan(limit(LIMITS.cascadeDelete));
  });
});
