/**
 * Roll-up summary values (Milestone 5-B): COUNT / SUM / MIN / MAX of number,
 * currency and percent fields stored in the master's data; recalculated in
 * the request's transaction on detail create, update, reparenting, delete and
 * cascade delete; the background recalculation (BullMQ) when a roll-up is
 * created or changed, the recalculate action, the master-detail field the
 * roll-up uses (relationship_field_id), list sort / filter.
 * Real Nest app + PostgreSQL + Redis. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type { FieldDetail, ObjectDetail, RecordDetail } from '@novacrm/shared';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, fieldErrors } from '../../test/api-harness';
import { type RollUpFixture, startRollUpFixture } from './rollup-test-fixture';

let fx: RollUpFixture;

// Account-like master ← Order (master-detail, reparenting allowed) with
// Amount (currency), Qty (number, 2 decimals), Rate (percent).
let Master: ObjectDetail;
let Order: ObjectDetail;

const value = (r: RecordDetail, f: string) => r.fields[f]?.value ?? null;
const display = (r: RecordDetail, f: string) => r.fields[f]?.display ?? null;

const rollUp = (apiName: string, settings: Record<string, unknown>) => ({
  apiName,
  type: 'roll_up_summary',
  settings: { summarized_object_id: Order.id, ...settings },
});

beforeAll(async () => {
  fx = await startRollUpFixture('rollup');
  Master = await fx.createObject('Customer');
  Order = await fx.createObject('Order');
  await fx.addField(Order.apiName, {
    apiName: 'Customer',
    type: 'master_detail',
    settings: { related_object_id: Master.id, allow_reparenting: true },
  });
  await fx.addField(Order.apiName, { apiName: 'Amount', type: 'currency' });
  await fx.addField(Order.apiName, {
    apiName: 'Qty',
    type: 'number',
    settings: { length: 16, decimal_places: 2 },
  });
  await fx.addField(Order.apiName, {
    apiName: 'Rate',
    type: 'percent',
    settings: { length: 3, decimal_places: 1 },
  });
  await fx.addField(Order.apiName, { apiName: 'Note', type: 'text' });

  for (const [apiName, settings] of [
    ['Orders', { function: 'COUNT' }],
    ['Total', { function: 'SUM', field_to_aggregate: 'Amount__c' }],
    ['MinQty', { function: 'MIN', field_to_aggregate: 'Qty__c' }],
    ['MaxRate', { function: 'MAX', field_to_aggregate: 'Rate__c' }],
    ['SumQty', { function: 'SUM', field_to_aggregate: 'Qty__c' }],
  ] as const) {
    await fx.addField(Master.apiName, rollUp(apiName, settings));
    await fx.waitReady(Master.apiName, `${apiName}__c`);
  }
});

afterAll(async () => {
  await fx?.close();
});

const customer = (name: string) => fx.created(Master.apiName, { Name: name });
const order = (customerId: string, data: Record<string, unknown> = {}) =>
  fx.created(Order.apiName, { Name: 'O', Customer__c: customerId, ...data });
const reload = (id: string) => fx.get(Master.apiName, id);

describe('values', () => {
  it('empty master: COUNT 0, SUM 0, MIN / MAX blank', async () => {
    const c = await customer('Empty');
    const r = await reload(c.id);
    expect(value(r, 'Orders__c')).toBe('0');
    expect(value(r, 'Total__c')).toBe('0');
    expect(value(r, 'SumQty__c')).toBe('0');
    expect(value(r, 'MinQty__c')).toBeNull();
    expect(value(r, 'MaxRate__c')).toBeNull();
    expect(display(r, 'Orders__c')).toBe('0');
    expect(display(r, 'Total__c')).toBe('¥0');
    // Stored like number fields (canonical decimal strings); blank = no key.
    const data = await fx.stored(c.id);
    expect(data).toMatchObject({ Orders__c: '0', Total__c: '0', SumQty__c: '0' });
    expect(data).not.toHaveProperty('MinQty__c');
  });

  it('create: COUNT, SUM, MIN, MAX with the aggregated field type and decimals', async () => {
    const c = await customer('Values');
    await order(c.id, { Amount__c: 1200, Qty__c: '1.5', Rate__c: 10 });
    await order(c.id, { Amount__c: 3000, Qty__c: '0.25', Rate__c: 12.5 });
    await order(c.id, { Note__c: 'no numbers' });

    const r = await reload(c.id);
    expect(value(r, 'Orders__c')).toBe('3');
    expect(value(r, 'Total__c')).toBe('4200');
    expect(value(r, 'MinQty__c')).toBe('0.25');
    expect(value(r, 'MaxRate__c')).toBe('12.5');
    expect(value(r, 'SumQty__c')).toBe('1.75');
    expect(display(r, 'Total__c')).toBe('¥4,200');
    expect(display(r, 'MinQty__c')).toBe('0.25');
    expect(display(r, 'MaxRate__c')).toBe('12.5%');
  });

  it('negative values and exact decimals (18 digits)', async () => {
    const c = await customer('Exact');
    await order(c.id, { Qty__c: '99999999999999.99' });
    await order(c.id, { Qty__c: '-0.01' });
    const r = await reload(c.id);
    expect(value(r, 'SumQty__c')).toBe('99999999999999.98');
    expect(value(r, 'MinQty__c')).toBe('-0.01');
  });

  it('the describe tells how the value is shown', async () => {
    const res = await call<{
      fields: {
        apiName: string;
        rollUpResultType?: string;
        decimalPlaces: number | null;
        readOnly: boolean;
        sortable: boolean;
      }[];
    }>(fx.api, `/records/${Master.apiName}/describe`, { token: fx.admin });
    const byName = new Map(res.body.fields.map((f) => [f.apiName, f]));
    expect(byName.get('Orders__c')).toMatchObject({
      rollUpResultType: 'number',
      decimalPlaces: 0,
      readOnly: true,
      sortable: true,
    });
    expect(byName.get('Total__c')).toMatchObject({
      rollUpResultType: 'currency',
      decimalPlaces: 0,
    });
    expect(byName.get('MaxRate__c')).toMatchObject({
      rollUpResultType: 'percent',
      decimalPlaces: 1,
    });
  });

  it('a roll-up value cannot be written', async () => {
    const c = await customer('ReadOnly');
    const res = await call(fx.api, `/records/${Master.apiName}/${c.id}`, {
      method: 'PATCH',
      token: fx.admin,
      body: { data: { Orders__c: '5' } },
    });
    expect(res.status).toBe(400);
  });
});

describe('recalculated in the same transaction', () => {
  it('update of an aggregated field; other changes leave the master untouched', async () => {
    const c = await customer('Update');
    const o = await order(c.id, { Amount__c: 100, Qty__c: '2' });
    await order(c.id, { Amount__c: 50, Qty__c: '3' });
    await fx.update(Order.apiName, o.id, { Amount__c: 1000, Qty__c: '5' });
    let r = await reload(c.id);
    expect(value(r, 'Total__c')).toBe('1050');
    expect(value(r, 'MinQty__c')).toBe('3');

    const before = r.updatedAt;
    await fx.update(Order.apiName, o.id, { Note__c: 'changed' });
    r = await reload(c.id);
    expect(value(r, 'Total__c')).toBe('1050');
    // A roll-up change is not an edit of the master by the user.
    expect(r.updatedAt).toBe(before);

    // Clearing a value: SUM without it, MIN of the others.
    await fx.update(Order.apiName, o.id, { Amount__c: null, Qty__c: null });
    r = await reload(c.id);
    expect(value(r, 'Total__c')).toBe('50');
    expect(value(r, 'MinQty__c')).toBe('3');
  });

  it('reparenting updates the old and the new master', async () => {
    const a = await customer('Old');
    const b = await customer('New');
    const o = await order(a.id, { Amount__c: 700, Rate__c: 30 });
    await order(a.id, { Amount__c: 300, Rate__c: 5 });

    await fx.update(Order.apiName, o.id, { Customer__c: b.id });
    const ra = await reload(a.id);
    const rb = await reload(b.id);
    expect([value(ra, 'Orders__c'), value(ra, 'Total__c'), value(ra, 'MaxRate__c')]).toEqual([
      '1',
      '300',
      '5',
    ]);
    expect([value(rb, 'Orders__c'), value(rb, 'Total__c'), value(rb, 'MaxRate__c')]).toEqual([
      '1',
      '700',
      '30',
    ]);
  });

  it('delete: the master loses the detail; MIN / MAX blank when none is left', async () => {
    const c = await customer('Delete');
    const o1 = await order(c.id, { Amount__c: 10, Qty__c: '1', Rate__c: 1 });
    const o2 = await order(c.id, { Amount__c: 20, Qty__c: '2', Rate__c: 2 });
    await fx.remove(Order.apiName, o1.id);
    let r = await reload(c.id);
    expect([value(r, 'Orders__c'), value(r, 'Total__c'), value(r, 'MinQty__c')]).toEqual([
      '1',
      '20',
      '2',
    ]);
    await fx.remove(Order.apiName, o2.id);
    r = await reload(c.id);
    expect(value(r, 'Orders__c')).toBe('0');
    expect(value(r, 'Total__c')).toBe('0');
    expect(value(r, 'MinQty__c')).toBeNull();
    expect(value(r, 'MaxRate__c')).toBeNull();
  });

  it('parallel writes on one master never lose a detail', async () => {
    const c = await customer('Parallel');
    await Promise.all(Array.from({ length: 12 }, (_, i) => order(c.id, { Amount__c: i + 1 })));
    const r = await reload(c.id);
    expect(value(r, 'Orders__c')).toBe('12');
    expect(value(r, 'Total__c')).toBe('78');
  });

  it('unknown or malformed detail ids: 404', async () => {
    for (const id of ['not-a-uuid', randomUUID()]) {
      const path = `/records/${Order.apiName}/${id}`;
      const edit = await call(fx.api, path, {
        method: 'PATCH',
        token: fx.admin,
        body: { data: { Amount__c: 1 } },
      });
      expect(edit.status).toBe(404);
      expect((await call(fx.api, path, { method: 'DELETE', token: fx.admin })).status).toBe(404);
    }
  });

  it('a failed write changes no roll-up (same transaction)', async () => {
    const c = await customer('Rollback');
    await order(c.id, { Amount__c: 5 });
    const res = await call(fx.api, `/records/${Order.apiName}`, {
      method: 'POST',
      token: fx.admin,
      body: { data: { Name: 'bad', Customer__c: c.id, Amount__c: 'not a number' } },
    });
    expect(res.status).toBe(400);
    expect(value(await reload(c.id), 'Orders__c')).toBe('1');
  });
});

describe('cascade delete (3 levels)', () => {
  // Region ← Branch (master-detail) ← Visit (master-detail).
  let Region: ObjectDetail;
  let Branch: ObjectDetail;
  let Visit: ObjectDetail;

  beforeAll(async () => {
    Region = await fx.createObject('Region');
    Branch = await fx.createObject('Branch');
    Visit = await fx.createObject('Visit');
    await fx.addField(Branch.apiName, {
      apiName: 'Region',
      type: 'master_detail',
      settings: { related_object_id: Region.id },
    });
    await fx.addField(Branch.apiName, { apiName: 'Budget', type: 'currency' });
    await fx.addField(Visit.apiName, {
      apiName: 'Branch',
      type: 'master_detail',
      settings: { related_object_id: Branch.id },
    });
    await fx.addField(Visit.apiName, { apiName: 'Cost', type: 'currency' });
    await fx.addField(Region.apiName, {
      apiName: 'Branches',
      type: 'roll_up_summary',
      settings: { summarized_object_id: Branch.id, function: 'COUNT' },
    });
    await fx.addField(Region.apiName, {
      apiName: 'Budget',
      type: 'roll_up_summary',
      settings: {
        summarized_object_id: Branch.id,
        function: 'SUM',
        field_to_aggregate: 'Budget__c',
      },
    });
    await fx.addField(Branch.apiName, {
      apiName: 'Visits',
      type: 'roll_up_summary',
      settings: { summarized_object_id: Visit.id, function: 'COUNT' },
    });
    await fx.waitReady(Region.apiName, 'Branches__c');
    await fx.waitReady(Region.apiName, 'Budget__c');
    await fx.waitReady(Branch.apiName, 'Visits__c');
  });

  it('deleting a branch (and its visits) updates the region', async () => {
    const region = await fx.created(Region.apiName, { Name: 'Kanto' });
    const b1 = await fx.created(Branch.apiName, {
      Name: 'B1',
      Region__c: region.id,
      Budget__c: 100,
    });
    const b2 = await fx.created(Branch.apiName, {
      Name: 'B2',
      Region__c: region.id,
      Budget__c: 40,
    });
    for (const b of [b1, b2]) {
      await fx.created(Visit.apiName, { Name: 'V', Branch__c: b.id, Cost__c: 1 });
      await fx.created(Visit.apiName, { Name: 'V', Branch__c: b.id, Cost__c: 2 });
    }
    expect(value(await fx.get(Branch.apiName, b1.id), 'Visits__c')).toBe('2');
    let r = await fx.get(Region.apiName, region.id);
    expect([value(r, 'Branches__c'), value(r, 'Budget__c')]).toEqual(['2', '140']);

    const result = await fx.remove(Branch.apiName, b1.id);
    expect(result.deletedCount).toBe(3);
    r = await fx.get(Region.apiName, region.id);
    expect([value(r, 'Branches__c'), value(r, 'Budget__c')]).toEqual(['1', '40']);
    expect(value(await fx.get(Branch.apiName, b2.id), 'Visits__c')).toBe('2');
  });

  it('deleting the top master deletes everything without errors', async () => {
    const region = await fx.created(Region.apiName, { Name: 'Kansai' });
    const b = await fx.created(Branch.apiName, { Name: 'B', Region__c: region.id });
    await fx.created(Visit.apiName, { Name: 'V', Branch__c: b.id });
    const result = await fx.remove(Region.apiName, region.id);
    expect(result.deletedCount).toBe(3);
    // The deleted master keeps its last values (an undelete restores them).
    expect(await fx.stored(region.id)).toMatchObject({ Branches__c: '1' });
  });
});

describe('background recalculation', () => {
  it('a new roll-up fills every existing master (再計算中 → ready)', async () => {
    const a = await customer('Bg A');
    const b = await customer('Bg B');
    await order(a.id, { Amount__c: 10 });
    await order(a.id, { Amount__c: 15 });
    await order(b.id, { Amount__c: 7 });

    const created = await fx.addField(
      Master.apiName,
      rollUp('MaxAmount', { function: 'MAX', field_to_aggregate: 'Amount__c' }),
    );
    expect(created.rollUpRecalc?.status).toMatch(/^(pending|running|ready)$/);
    const ready = await fx.waitReady(Master.apiName, 'MaxAmount__c');
    expect(ready.rollUpRecalc).toMatchObject({ status: 'ready', error: null });
    expect(ready.rollUpRecalc?.finishedAt).not.toBeNull();
    expect(value(await reload(a.id), 'MaxAmount__c')).toBe('15');
    expect(value(await reload(b.id), 'MaxAmount__c')).toBe('7');
  });

  it('changing the definition recalculates every master', async () => {
    const a = await customer('Def A');
    await order(a.id, { Amount__c: 10, Qty__c: '4' });
    await order(a.id, { Amount__c: 30, Qty__c: '1' });
    await fx.addField(
      Master.apiName,
      rollUp('Changing', { function: 'SUM', field_to_aggregate: 'Amount__c' }),
    );
    await fx.waitReady(Master.apiName, 'Changing__c');
    expect(value(await reload(a.id), 'Changing__c')).toBe('40');

    const res = await call<FieldDetail>(
      fx.api,
      `/metadata/objects/${Master.apiName}/fields/Changing__c`,
      {
        method: 'PATCH',
        token: fx.admin,
        body: { settings: { function: 'MIN', field_to_aggregate: 'Qty__c' } },
      },
    );
    expect(res.status).toBe(200);
    expect(res.body.rollUpRecalc?.status).not.toBe('failed');
    await fx.waitReady(Master.apiName, 'Changing__c');
    expect(value(await reload(a.id), 'Changing__c')).toBe('1');

    // Labels only: no new recalculation (the generation stays).
    const generation = async () =>
      (
        await fx.owner
          .selectFrom('field_definitions')
          .select('recalc_generation')
          .where('id', '=', res.body.id)
          .executeTakeFirstOrThrow()
      ).recalc_generation;
    const g = await generation();
    await call(fx.api, `/metadata/objects/${Master.apiName}/fields/Changing__c`, {
      method: 'PATCH',
      token: fx.admin,
      body: { labelEn: 'Smallest quantity' },
    });
    expect(await generation()).toBe(g);
  });

  it('POST …/recalculate repairs the values (admin only; roll-ups only)', async () => {
    const a = await customer('Repair');
    await order(a.id, { Amount__c: 9 });
    await fx.owner
      .updateTable('records')
      .set({ data: sql`data || '{"Total__c":"123456"}'::jsonb` })
      .where('id', '=', a.id)
      .execute();
    expect(value(await reload(a.id), 'Total__c')).toBe('123456');

    const path = `/metadata/objects/${Master.apiName}/fields/Total__c/recalculate`;
    expect((await call(fx.api, path, { method: 'POST', token: fx.standard })).status).toBe(403);
    const res = await call<FieldDetail>(fx.api, path, { method: 'POST', token: fx.admin });
    expect(res.status).toBe(202);
    expect(res.body.rollUpRecalc?.status).toBe('pending');
    await fx.waitReady(Master.apiName, 'Total__c');
    expect(value(await reload(a.id), 'Total__c')).toBe('9');

    const other = await call(
      fx.api,
      `/metadata/objects/${Order.apiName}/fields/Amount__c/recalculate`,
      {
        method: 'POST',
        token: fx.admin,
      },
    );
    expect(other.status).toBe(400);
    expect(other.body).toMatchObject({ code: 'FIELD_NOT_ROLL_UP' });
  });

  it('a job of an older generation stops; unfinished roll-ups are queued again', async () => {
    const field = await fx.getField(Master.apiName, 'Orders__c');
    const row = await fx.owner
      .selectFrom('field_definitions')
      .select('recalc_generation')
      .where('id', '=', field.id)
      .executeTakeFirstOrThrow();
    const stale = await fx.service.runJob({
      tenantId: fx.tenant.tenantId,
      fieldId: field.id,
      generation: row.recalc_generation - 1,
    });
    expect(stale).toBe('stale');

    // As if the API had stopped while the job was queued (or Redis was down).
    const a = await customer('Requeue');
    await order(a.id);
    await fx.owner
      .updateTable('field_definitions')
      .set({ recalc_status: 'pending', recalc_generation: row.recalc_generation + 1 })
      .where('id', '=', field.id)
      .execute();
    await fx.owner
      .updateTable('records')
      .set({ data: sql`data - 'Orders__c'` })
      .where('id', '=', a.id)
      .execute();
    expect(await fx.service.requeueUnfinished()).toBeGreaterThanOrEqual(1);
    await fx.waitReady(Master.apiName, 'Orders__c');
    expect(value(await reload(a.id), 'Orders__c')).toBe('1');
  });
});

describe('the master-detail field a roll-up uses', () => {
  // Transfer has two master-detail fields to Master: From and To.
  let Transfer: ObjectDetail;
  let fromField: FieldDetail;
  let toField: FieldDetail;

  beforeAll(async () => {
    Transfer = await fx.createObject('Transfer');
    fromField = await fx.addField(Transfer.apiName, {
      apiName: 'From',
      type: 'master_detail',
      settings: { related_object_id: Master.id },
    });
    toField = await fx.addField(Transfer.apiName, {
      apiName: 'To',
      type: 'master_detail',
      settings: { related_object_id: Master.id },
    });
  });

  const transferRollUp = (apiName: string, settings: Record<string, unknown> = {}) =>
    call<FieldDetail>(fx.api, `/metadata/objects/${Master.apiName}/fields`, {
      method: 'POST',
      token: fx.admin,
      body: {
        apiName,
        labelJa: '件数',
        labelEn: 'Count',
        type: 'roll_up_summary',
        settings: { summarized_object_id: Transfer.id, function: 'COUNT', ...settings },
      },
    });

  it('one master-detail field: chosen automatically', async () => {
    const f = await fx.getField(Master.apiName, 'Orders__c');
    const md = await fx.getField(Order.apiName, 'Customer__c');
    expect(f.config.relationship_field_id).toBe(md.id);
  });

  it('two: the field must be chosen, and must be one of them', async () => {
    const missing = await transferRollUp('Ambiguous');
    expect(missing.status).toBe(400);
    expect(fieldErrors(missing.body)).toContainEqual(
      expect.objectContaining({
        path: 'settings.relationship_field_id',
        code: 'FIELD_ROLL_UP_RELATIONSHIP_REQUIRED',
      }),
    );
    const wrong = await transferRollUp('Wrong', { relationship_field_id: randomUUID() });
    expect(wrong.status).toBe(400);
    const customerMd = await fx.getField(Order.apiName, 'Customer__c');
    const other = await transferRollUp('Other', { relationship_field_id: customerMd.id });
    expect(fieldErrors(other.body)).toContainEqual(
      expect.objectContaining({ code: 'FIELD_ROLL_UP_RELATIONSHIP_INVALID' }),
    );
  });

  it('counts by the chosen field only; the field cannot change afterwards', async () => {
    const res = await transferRollUp('Incoming', { relationship_field_id: toField.id });
    expect(res.status).toBe(201);
    await fx.waitReady(Master.apiName, 'Incoming__c');
    const a = await customer('Sender');
    const b = await customer('Receiver');
    await fx.created(Transfer.apiName, { Name: 'T1', From__c: a.id, To__c: b.id });
    await fx.created(Transfer.apiName, { Name: 'T2', From__c: a.id, To__c: b.id });
    expect(value(await reload(a.id), 'Incoming__c')).toBe('0');
    expect(value(await reload(b.id), 'Incoming__c')).toBe('2');

    const change = await call(fx.api, `/metadata/objects/${Master.apiName}/fields/Incoming__c`, {
      method: 'PATCH',
      token: fx.admin,
      body: { settings: { relationship_field_id: fromField.id } },
    });
    expect(change.status).toBe(400);
    expect(fieldErrors(change.body)).toContainEqual(
      expect.objectContaining({
        path: 'settings.relationship_field_id',
        code: 'FIELD_NOT_EDITABLE',
      }),
    );
  });

  it('deleting the master-detail field a roll-up uses: 409 FIELD_IN_USE (the other one can go)', async () => {
    const used = await call(fx.api, `/metadata/objects/${Transfer.apiName}/fields/To__c`, {
      method: 'DELETE',
      token: fx.admin,
    });
    expect(used.status).toBe(409);
    expect(used.body).toMatchObject({
      code: 'FIELD_IN_USE',
      details: {
        referencedBy: [
          {
            objectApiName: Master.apiName,
            fieldApiName: 'Incoming__c',
            reason: 'roll_up_relationship',
          },
        ],
      },
    });
    const unused = await call(fx.api, `/metadata/objects/${Transfer.apiName}/fields/From__c`, {
      method: 'DELETE',
      token: fx.admin,
    });
    expect(unused.status).toBe(204);
  });
});

describe('lists', () => {
  it('sort and filter on a roll-up (numeric, not text order)', async () => {
    const names = ['L9', 'L10', 'L0'];
    const counts = [9, 10, 0];
    const ids: string[] = [];
    for (const [i, name] of names.entries()) {
      const c = await customer(name);
      ids.push(c.id);
      for (let n = 0; n < counts[i]!; n++) await order(c.id);
    }
    const sorted = await fx.list(
      Master.apiName,
      `q=L&f.Orders__c.gte=1&sort=Orders__c&dir=desc&limit=50`,
    );
    const mine = sorted.records.filter((r) => ids.includes(r.id)).map((r) => r.name);
    expect(mine).toEqual(['L10', 'L9']);
  });
});

describe('tenant isolation', () => {
  it('another tenant cannot recalculate or see the roll-up', async () => {
    const other = await startRollUpFixture('rollup-b');
    try {
      const res = await call(
        other.api,
        `/metadata/objects/${Master.apiName}/fields/Orders__c/recalculate`,
        {
          method: 'POST',
          token: other.admin,
        },
      );
      expect(res.status).toBe(404);
    } finally {
      await other.close();
    }
  });
});
