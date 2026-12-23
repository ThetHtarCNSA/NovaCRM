/**
 * Formula values when records are read (Milestone 5-C): same-object,
 * cross-object (2 levels), nested formulas (same object and on the parent),
 * blank handling, #Error! for one field only, deleted parents, lists (values,
 * not sortable / filterable), parent records loaded in batches (one query per
 * level, RLS: another tenant's record is never read), Check Syntax and the
 * Insert Field picker across relationships, and 409 FIELD_IN_USE /
 * OBJECT_IN_USE for fields and objects a formula reaches.
 * Real Nest app + PostgreSQL. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type {
  FieldDetail,
  FormulaCheckResponse,
  FormulaPickerObject,
  ObjectDetail,
  RecordDetail,
  RecordListResponse,
} from '@novacrm/shared';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import { withTenant } from '../../database/tenant-context';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  loginToken,
  startApi,
  type TenantFixture,
} from '../../test/api-harness';
import { findObject } from '../metadata/metadata-rows';
import { FormulaValues } from './formula-values';
import { loadRecordFields } from './record-fields';

const env = getEnv();
const owner: Kysely<Database> = createDatabase(env.DATABASE_URL, 2);
const run = randomUUID().slice(0, 8);

/** App-role connection that counts the queries it runs. */
let queries = 0;
const counted = new Kysely<Database>({
  dialect: new PostgresDialect({
    pool: new Pool({ connectionString: env.DATABASE_APP_URL, max: 1 }),
  }),
  log: (event) => {
    if (event.level === 'query') queries += 1;
  },
});

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;
let adminB: string;
let counter = 0;

const recPath = (o: string, id?: string) =>
  `/records/${encodeURIComponent(o)}${id ? `/${id}` : ''}`;

async function createObject(label: string): Promise<ObjectDetail> {
  const res = await call<ObjectDetail>(api, '/metadata/objects', {
    method: 'POST',
    token: adminA,
    body: {
      apiName: `Fv_${run}_${++counter}`,
      labelJa: label,
      labelEn: label,
      pluralJa: label,
      pluralEn: label,
      deploymentStatus: 'deployed',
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

const formula = (
  apiName: string,
  text: string,
  returnType: string,
  extra: Record<string, unknown> = {},
) => ({ apiName, type: 'formula', settings: { formula: text, return_type: returnType, ...extra } });

async function post(o: string, data: Record<string, unknown>, token = adminA) {
  const res = await call<RecordDetail>(api, recPath(o), { method: 'POST', token, body: { data } });
  if (res.status !== 201) throw new Error(`create record failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function get(o: string, id: string, token = adminA) {
  const res = await call<RecordDetail>(api, recPath(o, id), { token });
  expect(res.status).toBe(200);
  return res.body;
}

// Person ← Company.Owner__c ← Deal.Company__c
let Person: ObjectDetail;
let Company: ObjectDetail;
let Deal: ObjectDetail;
let yamada: RecordDetail;
let nova: RecordDetail;

beforeAll(async () => {
  A = await createTenantFixture(owner, `fv-${run}-a`);
  B = await createTenantFixture(owner, `fv-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);

  Person = await createObject('人');
  Company = await createObject('会社');
  Deal = await createObject('案件');
  await addField(Company.apiName, {
    apiName: 'Rank',
    type: 'number',
    settings: { length: 16, decimal_places: 0 },
  });
  await addField(Company.apiName, {
    apiName: 'Share',
    type: 'percent',
    settings: { length: 3, decimal_places: 2 },
  });
  await addField(Company.apiName, {
    apiName: 'Owner',
    type: 'lookup',
    settings: { related_object_id: Person.id },
  });
  await addField(
    Company.apiName,
    formula('Score', 'Rank__c * 10', 'number', { decimal_places: 0 }),
  );
  await addField(Company.apiName, formula('Label', 'Name & " (" & Owner__r.Name & ")"', 'text'));

  await addField(Deal.apiName, {
    apiName: 'Amount',
    type: 'currency',
    settings: { length: 16, decimal_places: 0 },
  });
  await addField(Deal.apiName, {
    apiName: 'Qty',
    type: 'number',
    settings: { length: 16, decimal_places: 0 },
  });
  await addField(Deal.apiName, {
    apiName: 'Company',
    type: 'lookup',
    settings: { related_object_id: Company.id },
  });
  await addField(Deal.apiName, formula('Total', 'Amount__c * Qty__c', 'currency'));
  await addField(Deal.apiName, formula('Twice', 'Total__c * 2', 'currency'));
  await addField(
    Deal.apiName,
    formula('Ratio', 'Amount__c / Qty__c', 'number', { decimal_places: 2 }),
  );
  await addField(Deal.apiName, formula('CompanyName', 'Company__r.Name', 'text'));
  await addField(Deal.apiName, formula('OwnerName', 'Company__r.Owner__r.Name', 'text'));
  await addField(
    Deal.apiName,
    formula('CompanyScore', 'Company__r.Score__c + 1', 'number', { decimal_places: 0 }),
  );
  await addField(Deal.apiName, formula('CompanyLabel', 'Company__r.Label__c', 'text'));
  await addField(Deal.apiName, formula('Weighted', 'Amount__c * Company__r.Share__c', 'currency'));
  await addField(
    Deal.apiName,
    formula('RankZero', 'Company__r.Rank__c + 1', 'number', {
      decimal_places: 0,
      blank_handling: 'zero',
    }),
  );
  await addField(
    Deal.apiName,
    formula('RankBlank', 'Company__r.Rank__c + 1', 'number', {
      decimal_places: 0,
      blank_handling: 'blank',
    }),
  );
  await addField(Deal.apiName, formula('HasCompany', 'NOT(ISBLANK(Company__c))', 'checkbox'));

  yamada = await post(Person.apiName, { Name: '山田' });
  nova = await post(Company.apiName, {
    Name: 'ノヴァ',
    Rank__c: '3',
    Share__c: '25',
    Owner__c: yamada.id,
  });
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `fv-${run}-%`).execute();
  await owner.destroy();
  await counted.destroy();
});

describe('formula values on the record page / API', () => {
  it('same-object, cross-object (2 levels) and nested formulas', async () => {
    const deal = await post(Deal.apiName, {
      Name: 'D1',
      Amount__c: '1000',
      Qty__c: '3',
      Company__c: nova.id,
    });
    const f = (await get(Deal.apiName, deal.id)).fields;
    expect(f.Total__c).toEqual({ value: '3000', display: '¥3,000' });
    expect(f.Twice__c).toEqual({ value: '6000', display: '¥6,000' });
    expect(f.Ratio__c).toEqual({ value: '333.33', display: '333.33' });
    expect(f.CompanyName__c).toEqual({ value: 'ノヴァ', display: 'ノヴァ' });
    expect(f.OwnerName__c).toEqual({ value: '山田', display: '山田' });
    expect(f.CompanyScore__c).toEqual({ value: '31', display: '31' });
    expect(f.CompanyLabel__c).toEqual({ value: 'ノヴァ (山田)', display: 'ノヴァ (山田)' });
    expect(f.Weighted__c).toEqual({ value: '250', display: '¥250' });
    expect(f.HasCompany__c).toEqual({ value: true, display: 'はい' });
    // The create response has the values too.
    expect(deal.fields.OwnerName__c?.value).toBe('山田');
  });

  it('the parent formula itself is computed on its own record', async () => {
    const f = (await get(Company.apiName, nova.id)).fields;
    expect(f.Score__c).toEqual({ value: '30', display: '30' });
    expect(f.Label__c?.value).toBe('ノヴァ (山田)');
  });

  it('values follow changes of the parent (computed when read)', async () => {
    const company = await post(Company.apiName, { Name: '旧社名', Rank__c: '1' });
    const deal = await post(Deal.apiName, { Name: 'D2', Company__c: company.id });
    const res = await call(api, recPath(Company.apiName, company.id), {
      method: 'PATCH',
      token: adminA,
      body: { data: { Name: '新社名', Rank__c: '5' } },
    });
    expect(res.status).toBe(200);
    const f = (await get(Deal.apiName, deal.id)).fields;
    expect(f.CompanyName__c?.value).toBe('新社名');
    expect(f.CompanyScore__c?.value).toBe('51');
  });

  it('blank handling: zero vs blank, and a blank lookup', async () => {
    const deal = await post(Deal.apiName, { Name: 'D3', Amount__c: '100' });
    const f = (await get(Deal.apiName, deal.id)).fields;
    expect(f.RankZero__c).toEqual({ value: '1', display: '1' });
    expect(f.RankBlank__c).toEqual({ value: null, display: null });
    expect(f.CompanyName__c).toEqual({ value: null, display: null });
    expect(f.HasCompany__c).toEqual({ value: false, display: 'いいえ' });
    // Qty blank = 0 (zero handling) → Total 0.
    expect(f.Total__c).toEqual({ value: '0', display: '¥0' });
  });

  it('a runtime error shows #Error! for that field only', async () => {
    const deal = await post(Deal.apiName, { Name: 'D4', Amount__c: '100', Qty__c: '0' });
    const f = (await get(Deal.apiName, deal.id)).fields;
    expect(f.Ratio__c).toMatchObject({
      value: null,
      display: '#Error!',
      error: { code: 'FORMULA_DIVIDE_BY_ZERO', message: { ja: expect.any(String) } },
    });
    expect(f.Total__c).toEqual({ value: '0', display: '¥0' });
  });

  it('a soft-deleted parent is blank', async () => {
    const company = await post(Company.apiName, { Name: '削除予定', Rank__c: '9' });
    const deal = await post(Deal.apiName, { Name: 'D5', Company__c: company.id });
    await owner
      .updateTable('records')
      .set({
        is_deleted: true,
        deleted_at: new Date(),
        deleted_by: A.admin.id,
        delete_batch_id: randomUUID(),
      })
      .where('id', '=', company.id)
      .execute();
    const f = (await get(Deal.apiName, deal.id)).fields;
    expect(f.CompanyName__c).toEqual({ value: null, display: null });
    expect(f.RankBlank__c).toEqual({ value: null, display: null });
    expect(f.RankZero__c?.value).toBe('1');
  });

  it("another tenant's record is never read (RLS), even when its id is stored", async () => {
    const account = await call<RecordDetail>(api, recPath('Account'), {
      method: 'POST',
      token: adminB,
      body: { data: { Name: '他社の秘密' } },
    });
    expect(account.status).toBe(201);
    const deal = await post(Deal.apiName, { Name: 'D6' });
    // Only possible by hand: point A's lookup at B's record.
    await owner
      .updateTable('records')
      .set({ data: sql`data || jsonb_build_object('Company__c', ${account.body.id}::text)` })
      .where('id', '=', deal.id)
      .execute();
    const f = (await get(Deal.apiName, deal.id)).fields;
    expect(f.CompanyName__c).toEqual({ value: null, display: null });

    // The batch query itself finds nothing (not only the object check).
    await withTenant(counted, A.tenantId, async (trx) => {
      const object = await findObject(trx, Deal.apiName);
      const fields = await loadRecordFields(trx, object.id, new Map());
      const values = (await FormulaValues.prepare(trx, object, fields))!;
      const rows = await trx.selectFrom('records').selectAll().where('id', '=', deal.id).execute();
      await values.loadParents(trx, rows);
      expect(values.loadedParentCount).toBe(0);
    });
  });

  it('FLS of the formula field applies; parent fields are read in system mode', async () => {
    // Standard User may not read Person; the formula still shows its name.
    await owner
      .updateTable('object_permissions')
      .set({ can_read: false, can_create: false, can_edit: false, can_delete: false })
      .where('profile_id', '=', A.profileIds.get('standard_user')!)
      .where('object_id', '=', Person.id)
      .execute();
    const deal = await post(Deal.apiName, { Name: 'D7', Company__c: nova.id });
    const f = (await get(Deal.apiName, deal.id, standardA)).fields;
    expect(f.OwnerName__c?.value).toBe('山田');
  });
});

describe('lists', () => {
  it('formula columns have values; they are not sortable or filterable', async () => {
    const res = await call<RecordListResponse>(api, `${recPath(Deal.apiName)}?limit=50`, {
      token: adminA,
    });
    expect(res.status).toBe(200);
    const d1 = res.body.records.find((r) => r.name === 'D1')!;
    expect(d1.fields.OwnerName__c?.value).toBe('山田');
    expect(d1.fields.Total__c?.display).toBe('¥3,000');

    const describe = await call<{ fields: { apiName: string; sortable: boolean }[] }>(
      api,
      `${recPath(Deal.apiName)}/describe`,
      { token: adminA },
    );
    expect(describe.body.fields.find((x) => x.apiName === 'Total__c')?.sortable).toBe(false);

    const sort = await call(api, `${recPath(Deal.apiName)}?sort=Total__c`, { token: adminA });
    expect(sort.status).toBe(400);
    const filter = await call(api, `${recPath(Deal.apiName)}?f.Total__c.eq=1`, { token: adminA });
    expect(filter.status).toBe(400);
  });

  it('parents are loaded in batches: one query per relationship level, whatever the page size', async () => {
    const companies = [];
    for (let i = 0; i < 4; i += 1) {
      const person = await post(Person.apiName, { Name: `P${i}` });
      companies.push(await post(Company.apiName, { Name: `C${i}`, Owner__c: person.id }));
    }
    for (let i = 0; i < 12; i += 1) {
      await post(Deal.apiName, { Name: `Batch${i}`, Company__c: companies[i % 4]!.id });
    }
    await withTenant(counted, A.tenantId, async (trx) => {
      const object = await findObject(trx, Deal.apiName);
      const fields = await loadRecordFields(trx, object.id, new Map());
      const values = (await FormulaValues.prepare(trx, object, fields))!;
      expect(values.parentPaths).toEqual([[`Company__c`], [`Company__c`, 'Owner__c']]);
      const rows = await trx
        .selectFrom('records')
        .selectAll()
        .where('object_id', '=', object.id)
        .where(sql<boolean>`name like 'Batch%'`)
        .execute();
      expect(rows).toHaveLength(12);
      queries = 0;
      await values.loadParents(trx, rows);
      expect(queries).toBe(2);
      expect(values.loadedParentCount).toBe(8);
    });
  });
});

describe('Check Syntax and Insert Field picker across relationships', () => {
  it('accepts parent paths and reports unknown ones with their position', async () => {
    const ok = await call<FormulaCheckResponse>(api, '/metadata/formula/check', {
      method: 'POST',
      token: adminA,
      body: {
        objectApiName: Deal.apiName,
        formula: 'company__r.owner__r.name & Company__r.Label__c',
        returnType: 'text',
      },
    });
    expect(ok.body).toEqual({
      ok: true,
      references: ['Company__r.Owner__r.Name', 'Company__r.Label__c'],
      resultType: 'text',
    });
    const bad = await call<FormulaCheckResponse>(api, '/metadata/formula/check', {
      method: 'POST',
      token: adminA,
      body: { objectApiName: Deal.apiName, formula: '"a" & Company__c.Name', returnType: 'text' },
    });
    expect(bad.body).toMatchObject({
      ok: false,
      error: {
        code: 'FORMULA_RELATIONSHIP_NAME_REQUIRED',
        position: 6,
        params: { expected: 'Company__r' },
      },
    });
  });

  it('refuses to save a formula deeper than 5 levels (self lookups)', async () => {
    const Node = await createObject('ノード');
    await addField(Node.apiName, {
      apiName: 'Up',
      type: 'lookup',
      settings: { related_object_id: Node.id },
    });
    await addField(Node.apiName, formula('Five', 'Up__r.Up__r.Up__r.Up__r.Up__r.Name', 'text'));
    const res = await call(api, `/metadata/objects/${Node.apiName}/fields`, {
      method: 'POST',
      token: adminA,
      body: {
        labelJa: 'x',
        labelEn: 'x',
        ...formula('Six', 'Up__r.Five__c', 'text'),
      },
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      details: { formulaError: { code: 'FORMULA_RELATIONSHIP_TOO_DEEP' } },
    });
  });

  it('picker: fields with relationship names to step into', async () => {
    const res = await call<FormulaPickerObject>(api, `/metadata/formula/fields/${Deal.apiName}`, {
      token: adminA,
    });
    expect(res.status).toBe(200);
    const company = res.body.fields.find((f) => f.apiName === 'Company__c');
    expect(company).toMatchObject({
      usable: true,
      relationshipName: 'Company__r',
      relatedObject: { apiName: Company.apiName },
    });
    expect(res.body.fields.find((f) => f.apiName === 'Amount__c')?.relationshipName).toBeNull();
    const standard = await call(api, `/metadata/formula/fields/${Deal.apiName}`, {
      token: standardA,
    });
    expect(standard.status).toBe(403);
  });
});

describe('FIELD_IN_USE / OBJECT_IN_USE through relationships', () => {
  it('a parent field read by a child formula cannot be deleted', async () => {
    const res = await call(api, `/metadata/objects/${Company.apiName}/fields/Rank__c`, {
      method: 'DELETE',
      token: adminA,
    });
    expect(res.status).toBe(409);
    const refs = (
      res.body as { details: { referencedBy: { objectApiName: string; fieldApiName: string }[] } }
    ).details.referencedBy;
    expect(refs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ objectApiName: Company.apiName, fieldApiName: 'Score__c' }),
        expect.objectContaining({ objectApiName: Deal.apiName, fieldApiName: 'RankZero__c' }),
        expect.objectContaining({ objectApiName: Deal.apiName, fieldApiName: 'RankBlank__c' }),
      ]),
    );
  });

  it('a lookup used in a formula path cannot be deleted (same object and through a parent)', async () => {
    const own = await call(api, `/metadata/objects/${Deal.apiName}/fields/Company__c`, {
      method: 'DELETE',
      token: adminA,
    });
    expect(own.status).toBe(409);
    expect(own.body).toMatchObject({
      code: 'FIELD_IN_USE',
      details: {
        referencedBy: expect.arrayContaining([
          expect.objectContaining({ fieldApiName: 'CompanyName__c', reason: 'formula' }),
        ]),
      },
    });
    const parent = await call(api, `/metadata/objects/${Company.apiName}/fields/Owner__c`, {
      method: 'DELETE',
      token: adminA,
    });
    expect(parent.status).toBe(409);
    expect(parent.body).toMatchObject({
      details: {
        referencedBy: expect.arrayContaining([
          expect.objectContaining({ objectApiName: Deal.apiName, fieldApiName: 'OwnerName__c' }),
          expect.objectContaining({ objectApiName: Company.apiName, fieldApiName: 'Label__c' }),
        ]),
      },
    });
  });

  it('an object whose records a formula reads cannot be deleted', async () => {
    const res = await call(api, `/metadata/objects/${Person.apiName}`, {
      method: 'DELETE',
      token: adminA,
    });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'OBJECT_IN_USE',
      details: {
        referencedBy: expect.arrayContaining([
          expect.objectContaining({ fieldApiName: 'Owner__c', type: 'lookup' }),
          expect.objectContaining({
            objectApiName: Deal.apiName,
            fieldApiName: 'OwnerName__c',
            type: 'formula',
          }),
        ]),
      },
    });
  });

  it('an unused field can still be deleted', async () => {
    await addField(Company.apiName, { apiName: 'Unused', type: 'text', settings: { length: 10 } });
    const res = await call(api, `/metadata/objects/${Company.apiName}/fields/Unused__c`, {
      method: 'DELETE',
      token: adminA,
    });
    expect(res.status).toBe(204);
  });
});
