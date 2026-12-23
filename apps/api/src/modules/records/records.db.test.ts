/**
 * Record storage (Milestone 4-A): the records table (RLS, indexes), tenant
 * isolation, Unique / External ID indexes kept in step with the field API
 * (create, PATCH, DELETE, duplicates refused), auto numbers (record name and
 * auto_number fields, concurrency, "generate for existing records"), and
 * field delete / length changes with stored data.
 * Real Nest app + PostgreSQL; records are written as the RLS app role.
 * Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type { FieldDetail, ObjectDetail } from '@novacrm/shared';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../../common/app-error';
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
import { insertRecords, type NewRecord, recordUniqueIndexName } from './record-store';

const env = getEnv();
const owner: Kysely<Database> = createDatabase(env.DATABASE_URL, 2);
/** RLS app role; enough connections for the parallel auto number test. */
const app: Kysely<Database> = createDatabase(env.DATABASE_APP_URL, 20);
const run = randomUUID().slice(0, 8);

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;

let counter = 0;
const uniqueName = () => `Rec_${run}_${++counter}`;
const objectPath = (o: string) => `/metadata/objects/${encodeURIComponent(o)}`;
const fieldPath = (o: string, f: string) => `${objectPath(o)}/fields/${encodeURIComponent(f)}`;

async function createObject(body: Record<string, unknown> = {}): Promise<ObjectDetail> {
  const res = await call<ObjectDetail>(api, '/metadata/objects', {
    method: 'POST',
    token: adminA,
    body: {
      apiName: uniqueName(),
      labelJa: 'テスト',
      labelEn: 'Test',
      pluralJa: 'テスト',
      pluralEn: 'Tests',
      ...body,
    },
  });
  if (res.status !== 201) throw new Error(`create object failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

function postField(o: string, body: Record<string, unknown>) {
  return call<FieldDetail>(api, `${objectPath(o)}/fields`, {
    method: 'POST',
    token: adminA,
    body: { labelJa: '項目', labelEn: 'Field', ...body },
  });
}

async function addField(o: string, body: Record<string, unknown>): Promise<FieldDetail> {
  const res = await postField(o, body);
  if (res.status !== 201) throw new Error(`create field failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

function patchField(o: string, f: string, body: Record<string, unknown>) {
  return call<FieldDetail>(api, fieldPath(o, f), { method: 'PATCH', token: adminA, body });
}

/** Inserts records as the app role in tenant A (one transaction). */
function insertA(objectId: string, records: Partial<NewRecord>[], now?: Date) {
  return withTenant(app, A.tenantId, (trx) =>
    insertRecords(
      trx,
      { tenantId: A.tenantId, userId: A.admin.id },
      objectId,
      records.map((r) => ({ ownerId: A.admin.id, name: 'R', ...r })),
      now,
    ),
  );
}

/** The error insertA() fails with (throws if it succeeds). */
async function insertError(objectId: string, record: Partial<NewRecord>): Promise<AppError> {
  try {
    await insertA(objectId, [record]);
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('insert succeeded');
}

async function indexDef(fieldId: string): Promise<string | undefined> {
  const { rows } = await sql<{ indexdef: string }>`
    select indexdef from pg_indexes
    where tablename = 'records' and indexname = ${recordUniqueIndexName(fieldId)}
  `.execute(owner);
  return rows[0]?.indexdef;
}

async function recordData(objectId: string) {
  return owner
    .selectFrom('records')
    .select(['name', 'data', 'created_at'])
    .where('object_id', '=', objectId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
}

beforeAll(async () => {
  A = await createTenantFixture(owner, `records-${run}-a`);
  B = await createTenantFixture(owner, `records-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `records-${run}-%`).execute();
  await owner.destroy();
  await app.destroy();
});

describe('records table', () => {
  it('has RLS, the GIN index on data and the (tenant, object, created_at) index', async () => {
    const { rows: rls } = await sql<{ relrowsecurity: boolean }>`
      select relrowsecurity from pg_class where relname = 'records'
    `.execute(owner);
    expect(rls[0]?.relrowsecurity).toBe(true);
    const { rows } = await sql<{ indexname: string; indexdef: string }>`
      select indexname, indexdef from pg_indexes where tablename = 'records'
    `.execute(owner);
    const defs = new Map(rows.map((r) => [r.indexname, r.indexdef]));
    expect(defs.get('records_data_gin')).toMatch(/USING gin \(data\)/);
    expect(defs.get('records_object_created_idx')).toMatch(/\(tenant_id, object_id, created_at\)/);
  });

  it('only accepts a JSON object as data', async () => {
    await expect(
      withTenant(owner, A.tenantId, (trx) =>
        trx
          .insertInto('records')
          .values({
            tenant_id: A.tenantId,
            object_id: A.objectIds.get('Account')!,
            name: 'x',
            owner_id: A.admin.id,
            created_by: A.admin.id,
            updated_by: A.admin.id,
            data: '[]',
          })
          .execute(),
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it('the app role cannot run the index function directly', async () => {
    await expect(
      withTenant(app, A.tenantId, (trx) =>
        sql`select records_apply_unique_index(
              ${randomUUID()}::uuid, ${A.tenantId}::uuid, ${randomUUID()}::uuid,
              'X', 'text', false, false)`.execute(trx),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe('tenant isolation', () => {
  it('tenant B cannot read, change or delete tenant A records', async () => {
    const accountA = A.objectIds.get('Account')!;
    const [record] = await insertA(accountA, [{ name: `Iso ${run}` }]);

    const seenByB = await withTenant(app, B.tenantId, (trx) =>
      trx.selectFrom('records').select('id').where('id', '=', record!.id).execute(),
    );
    expect(seenByB).toEqual([]);

    const changed = await withTenant(app, B.tenantId, async (trx) => {
      const u = await trx
        .updateTable('records')
        .set({ name: 'hacked' })
        .where('id', '=', record!.id)
        .executeTakeFirst();
      const d = await trx.deleteFrom('records').where('id', '=', record!.id).executeTakeFirst();
      return Number(u.numUpdatedRows) + Number(d.numDeletedRows);
    });
    expect(changed).toBe(0);

    // Without a tenant context nothing is visible.
    const noContext = await app
      .selectFrom('records')
      .select('id')
      .where('id', '=', record!.id)
      .execute();
    expect(noContext).toEqual([]);

    const stored = await owner
      .selectFrom('records')
      .select('name')
      .where('id', '=', record!.id)
      .executeTakeFirstOrThrow();
    expect(stored.name).toBe(`Iso ${run}`);
  });

  it('tenant B cannot insert a record into tenant A', async () => {
    await expect(
      withTenant(app, B.tenantId, (trx) =>
        trx
          .insertInto('records')
          .values({
            tenant_id: A.tenantId,
            object_id: A.objectIds.get('Account')!,
            name: 'x',
            owner_id: A.admin.id,
            created_by: A.admin.id,
            updated_by: A.admin.id,
          })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('tenant B cannot use tenant A objects or users (composite foreign keys)', async () => {
    await expect(
      withTenant(app, B.tenantId, (trx) =>
        trx
          .insertInto('records')
          .values({
            tenant_id: B.tenantId,
            object_id: A.objectIds.get('Account')!,
            name: 'x',
            owner_id: B.admin.id,
            created_by: B.admin.id,
            updated_by: B.admin.id,
          })
          .execute(),
      ),
    ).rejects.toThrow(/foreign key/);
  });
});

describe('unique / External ID indexes', () => {
  it('a unique text field is case-insensitive by default', async () => {
    const o = await createObject();
    const f = await addField(o.apiName, {
      apiName: 'Code',
      type: 'text',
      settings: { unique: true },
    });
    expect(await indexDef(f.id)).toMatch(/lower\(\(data ->> 'Code__c'::text\)\)/);

    await insertA(o.id, [{ data: { Code__c: 'ABC' } }]);
    const error = await insertError(o.id, { data: { Code__c: 'abc' } });
    expect(error.status).toBe(409);
    expect(error.code).toBe('RECORD_DUPLICATE_VALUE');
    expect(error.fieldErrors).toEqual([{ path: 'data.Code__c', code: 'FIELD_DUPLICATE' }]);

    // Blank values never collide; deleted records do not count.
    await insertA(o.id, [{ data: {} }, { data: { Code__c: null } }, { data: {} }]);
    await owner
      .updateTable('records')
      .set({
        is_deleted: true,
        deleted_at: new Date(),
        deleted_by: sql<string>`created_by`,
        delete_batch_id: sql<string>`uuid_generate_v7()`,
      })
      .where('object_id', '=', o.id)
      .where(sql<boolean>`data ->> 'Code__c' = 'ABC'`)
      .execute();
    await expect(insertA(o.id, [{ data: { Code__c: 'abc' } }])).resolves.toHaveLength(1);
  });

  it('a case-sensitive unique field only refuses the exact same value', async () => {
    const o = await createObject();
    const f = await addField(o.apiName, {
      apiName: 'Code',
      type: 'text',
      settings: { unique: true, case_sensitive: true },
    });
    expect(await indexDef(f.id)).not.toMatch(/lower\(/);
    await insertA(o.id, [{ data: { Code__c: 'ABC' } }, { data: { Code__c: 'abc' } }]);
    expect((await insertError(o.id, { data: { Code__c: 'ABC' } })).code).toBe(
      'RECORD_DUPLICATE_VALUE',
    );
  });

  it('External ID, email and number fields are indexed too (1 = 1.0)', async () => {
    const o = await createObject();
    const ext = await addField(o.apiName, {
      apiName: 'Ext',
      type: 'text',
      settings: { external_id: true },
    });
    const mail = await addField(o.apiName, {
      apiName: 'Mail',
      type: 'email',
      settings: { unique: true },
    });
    const num = await addField(o.apiName, {
      apiName: 'Num',
      type: 'number',
      settings: { unique: true },
    });
    for (const f of [ext, mail, num]) expect(await indexDef(f.id)).toBeDefined();

    await insertA(o.id, [{ data: { Ext__c: 'E1', Mail__c: 'a@example.jp', Num__c: 1 } }]);
    expect((await insertError(o.id, { data: { Ext__c: 'e1' } })).fieldErrors[0]?.path).toBe(
      'data.Ext__c',
    );
    expect(
      (await insertError(o.id, { data: { Mail__c: 'A@Example.JP' } })).fieldErrors[0]?.path,
    ).toBe('data.Mail__c');
    expect((await insertError(o.id, { data: { Num__c: 1.0 } })).fieldErrors[0]?.path).toBe(
      'data.Num__c',
    );
    await expect(insertA(o.id, [{ data: { Num__c: 2 } }])).resolves.toHaveLength(1);
  });

  it('PATCH creates, re-creates and drops the index; duplicates are refused with 409', async () => {
    const o = await createObject();
    const f = await addField(o.apiName, { apiName: 'Code', type: 'text' });
    expect(await indexDef(f.id)).toBeUndefined();
    await insertA(o.id, [{ data: { Code__c: 'x1' } }, { data: { Code__c: 'X1' } }]);

    // Case-insensitive unique: x1 / X1 are duplicates.
    const refused = await patchField(o.apiName, f.apiName, { settings: { unique: true } });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      code: 'FIELD_DUPLICATE_VALUES',
      message: { ja: expect.any(String), en: expect.any(String) },
      details: { values: [expect.stringMatching(/^x1$/i)] },
    });
    expect(await indexDef(f.id)).toBeUndefined();

    // Case-sensitive unique: allowed.
    const ok = await patchField(o.apiName, f.apiName, {
      settings: { unique: true, case_sensitive: true },
    });
    expect(ok.status).toBe(200);
    expect(await indexDef(f.id)).not.toMatch(/lower\(/);

    // Back to case-insensitive: the index would be broken → refused, unchanged.
    const back = await patchField(o.apiName, f.apiName, { settings: { case_sensitive: false } });
    expect(back.status).toBe(409);
    expect(await indexDef(f.id)).toBeDefined();

    const off = await patchField(o.apiName, f.apiName, {
      settings: { unique: false, case_sensitive: false },
    });
    expect(off.status).toBe(200);
    expect(await indexDef(f.id)).toBeUndefined();
  });

  it('deleting the field or its object drops the index', async () => {
    const o = await createObject();
    const f1 = await addField(o.apiName, {
      apiName: 'A',
      type: 'text',
      settings: { unique: true },
    });
    const f2 = await addField(o.apiName, {
      apiName: 'B',
      type: 'text',
      settings: { unique: true },
    });
    const del = await call(api, fieldPath(o.apiName, f1.apiName), {
      method: 'DELETE',
      token: adminA,
    });
    expect(del.status).toBe(204);
    expect(await indexDef(f1.id)).toBeUndefined();

    const delObject = await call(api, objectPath(o.apiName), { method: 'DELETE', token: adminA });
    expect(delObject.status).toBe(204);
    expect(await indexDef(f2.id)).toBeUndefined();
  });
});

describe('auto numbers', () => {
  it('50 parallel creates get 50 different record names', async () => {
    const o = await createObject({
      recordNameType: 'auto_number',
      autoNumberFormat: 'A-{0000}',
      autoNumberStart: 1,
    });
    const field = await addField(o.apiName, {
      apiName: 'Seq',
      type: 'auto_number',
      settings: { display_format: 'S{000}', starting_number: 500 },
    });
    expect(field.apiName).toBe('Seq__c');

    const results = await Promise.all(
      Array.from({ length: 50 }, () => insertA(o.id, [{ name: undefined }])),
    );
    const names = results.map((r) => r[0]!.name);
    const seqs = results.map((r) => r[0]!.data.Seq__c);
    expect(new Set(names).size).toBe(50);
    expect([...names].sort()).toEqual(
      Array.from({ length: 50 }, (_, i) => `A-${String(i + 1).padStart(4, '0')}`),
    );
    expect(new Set(seqs).size).toBe(50);
    expect([...seqs].sort()).toEqual(Array.from({ length: 50 }, (_, i) => `S${500 + i}`));

    const object = await owner
      .selectFrom('object_definitions')
      .select('auto_number_next')
      .where('id', '=', o.id)
      .executeTakeFirstOrThrow();
    expect(object.auto_number_next).toBe('51');
  });

  it('fills date tokens with the date in Asia/Tokyo', async () => {
    const o = await createObject({
      recordNameType: 'auto_number',
      autoNumberFormat: 'INV-{YYYY}{MM}{DD}-{YY}-{00}',
      autoNumberStart: 7,
    });
    // 2026-12-31 16:30 UTC = 2027-01-01 01:30 in Tokyo.
    const [r] = await insertA(o.id, [{}], new Date('2026-12-31T16:30:00Z'));
    expect(r!.name).toBe('INV-20270101-27-07');
  });

  it('a Text record name is required', async () => {
    const o = await createObject();
    const error = await insertError(o.id, { name: '  ' });
    expect(error.status).toBe(400);
    expect(error.fieldErrors).toEqual([{ path: 'name', code: 'FIELD_REQUIRED' }]);
  });

  it('"generate for existing records" numbers them in creation order', async () => {
    const o = await createObject();
    for (const [i, day] of ['2026-01-03', '2026-01-01', '2026-01-02'].entries()) {
      await insertA(o.id, [{ name: `R${i}` }], new Date(`${day}T00:00:00Z`));
    }
    await addField(o.apiName, {
      apiName: 'Gen',
      type: 'auto_number',
      settings: {
        display_format: 'G-{MM}{DD}-{000}',
        starting_number: 100,
        generate_for_existing: true,
      },
    });
    await addField(o.apiName, {
      apiName: 'NoGen',
      type: 'auto_number',
      settings: { display_format: 'N-{0}', starting_number: 1 },
    });
    let rows = await recordData(o.id);
    expect(rows.map((r) => [r.name, r.data.Gen__c, r.data.NoGen__c])).toEqual([
      ['R1', 'G-0101-100', undefined],
      ['R2', 'G-0102-101', undefined],
      ['R0', 'G-0103-102', undefined],
    ]);

    await insertA(o.id, [{ name: 'New' }], new Date('2026-02-01T00:00:00Z'));
    rows = await recordData(o.id);
    expect(rows.at(-1)!.data).toEqual({ Gen__c: 'G-0201-103', NoGen__c: 'N-1' });
  });

  it('a new starting number restarts the field counter', async () => {
    const o = await createObject();
    await addField(o.apiName, {
      apiName: 'Seq',
      type: 'auto_number',
      settings: { display_format: '{0}', starting_number: 1 },
    });
    await insertA(o.id, [{}]);
    const res = await patchField(o.apiName, 'Seq__c', { settings: { starting_number: 1000 } });
    expect(res.status).toBe(200);
    const [r] = await insertA(o.id, [{}]);
    expect(r!.data.Seq__c).toBe('1000');
  });
});

describe('field changes with stored data', () => {
  it('deleting a field removes its key from every record', async () => {
    const o = await createObject();
    await addField(o.apiName, { apiName: 'Gone', type: 'text' });
    await addField(o.apiName, { apiName: 'Kept', type: 'text' });
    await insertA(o.id, [
      { data: { Gone__c: 'a', Kept__c: 'b' } },
      { data: { Gone__c: 'c' } },
      { data: {} },
    ]);
    const res = await call(api, fieldPath(o.apiName, 'Gone__c'), {
      method: 'DELETE',
      token: adminA,
    });
    expect(res.status).toBe(204);
    const data = (await recordData(o.id)).map((r) => JSON.stringify(r.data));
    expect(data.sort()).toEqual(['{"Kept__c":"b"}', '{}', '{}']);
  });

  it('shrinking the length below a stored value is refused with 409', async () => {
    const o = await createObject();
    await addField(o.apiName, { apiName: 'Memo', type: 'text', settings: { length: 100 } });
    await insertA(o.id, [
      { data: { Memo__c: '日本語の十文字テキスト' } },
      { data: { Memo__c: 'abc' } },
    ]);

    const refused = await patchField(o.apiName, 'Memo__c', { settings: { length: 5 } });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      code: 'FIELD_LENGTH_BELOW_DATA',
      details: { maxStoredLength: 11, fields: [{ path: 'settings.length' }] },
    });
    expect((refused.body as unknown as { message: { ja: string } }).message.ja).toContain('11');

    expect((await patchField(o.apiName, 'Memo__c', { settings: { length: 11 } })).status).toBe(200);
    expect((await patchField(o.apiName, 'Memo__c', { settings: { length: 255 } })).status).toBe(
      200,
    );
  });
});
