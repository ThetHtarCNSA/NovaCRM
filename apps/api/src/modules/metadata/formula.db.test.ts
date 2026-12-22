/**
 * Formula Check Syntax API (POST /metadata/formula/check): admin-only access,
 * 200 with { ok: true, references, resultType } or { ok: false, error } for a
 * wrong formula, 400 for an invalid body, 404 for an unknown object,
 * circular references through saved formula fields, tenant isolation.
 * Real Nest app + PostgreSQL (RLS app role). Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type { FormulaCheckResponse, ObjectDetail } from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  fieldErrors,
  loginToken,
  startApi,
  type TenantFixture,
} from '../../test/api-harness';

const owner: Kysely<Database> = createDatabase(getEnv().DATABASE_URL, 2);
const run = randomUUID().slice(0, 8);

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;
let adminB: string;
let counter = 0;

function check(body: Record<string, unknown>, token = adminA) {
  return call<FormulaCheckResponse>(api, '/metadata/formula/check', {
    method: 'POST',
    token,
    body,
  });
}

async function createObject(): Promise<ObjectDetail> {
  const res = await call<ObjectDetail>(api, '/metadata/objects', {
    method: 'POST',
    token: adminA,
    body: {
      apiName: `Formula_${run}_${++counter}`,
      labelJa: '数式',
      labelEn: 'Formula',
      pluralJa: '数式',
      pluralEn: 'Formulas',
    },
  });
  if (res.status !== 201) throw new Error(`create object failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function addField(objectApiName: string, body: Record<string, unknown>): Promise<void> {
  const res = await call(api, `/metadata/objects/${objectApiName}/fields`, {
    method: 'POST',
    token: adminA,
    body: { labelJa: '項目', labelEn: 'Field', ...body },
  });
  if (res.status !== 201) throw new Error(`create field failed: ${JSON.stringify(res.body)}`);
}

beforeAll(async () => {
  A = await createTenantFixture(owner, `formula-${run}-a`);
  B = await createTenantFixture(owner, `formula-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `formula-${run}-%`).execute();
  await owner.destroy();
});

describe('access control', () => {
  it('requires a login (401) and an admin (403)', async () => {
    const body = { objectApiName: 'Opportunity', formula: '1', returnType: 'number' };
    expect((await check(body, '')).status).toBe(401);
    const res = await check(body, standardA);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'AUTH_FORBIDDEN' });
  });
});

describe('POST /metadata/formula/check', () => {
  it('a valid formula → 200 ok with references (as defined) and the result type', async () => {
    const res = await check({
      objectApiName: 'opportunity',
      formula: 'IF(ISPICKVAL(stagename, "ClosedWon"), AMOUNT, Amount * Probability)',
      returnType: 'currency',
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      references: ['StageName', 'Amount', 'Probability'],
      resultType: 'number',
    });
  });

  it('date arithmetic on standard fields', async () => {
    const res = await check({
      objectApiName: 'Opportunity',
      formula: 'CloseDate + 30',
      returnType: 'date',
    });
    expect(res.body).toMatchObject({ ok: true, resultType: 'date' });
  });

  it('a wrong formula → 200 ok:false with code, code-point position and ja/en message', async () => {
    const res = await check({
      objectApiName: 'Opportunity',
      formula: '"商談：" & Amount',
      returnType: 'text',
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: false,
      error: {
        code: 'FORMULA_OPERAND_TYPE',
        position: 6,
        length: 1,
        params: {
          operator: '&',
          left: { ja: 'テキスト', en: 'Text' },
          right: { ja: '数値', en: 'Number' },
        },
        message: {
          ja: '7文字目: 演算子 & はテキストと数値には使用できません。',
          en: 'Character 7: Operator & cannot be used with Text and Number.',
        },
      },
    });
  });

  it.each([
    ['Amount ＊ 2', 'number', 'FORMULA_FULLWIDTH_CHARACTER'],
    ['IF(Amount > 0, 1', 'number', 'FORMULA_UNCLOSED_PAREN'],
    ['Missing__c', 'number', 'FORMULA_UNKNOWN_FIELD'],
    ['StageName', 'text', 'FORMULA_PICKLIST_NOT_ALLOWED'],
    ['ROUND(Amount)', 'number', 'FORMULA_ARG_COUNT'],
    ['YEAR(Amount)', 'number', 'FORMULA_ARG_TYPE'],
    ['Amount', 'checkbox', 'FORMULA_RETURN_TYPE_MISMATCH'],
    ['1'.repeat(3901), 'number', 'FORMULA_TOO_COMPLEX'],
    ['', 'number', 'FORMULA_EMPTY'],
  ])('%j → %s', async (formula, returnType, code) => {
    const res = await check({ objectApiName: 'Opportunity', formula, returnType });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: false, error: { code } });
  });

  it('circular references through saved formula fields (fieldApiName = the edited field)', async () => {
    const obj = await createObject();
    await addField(obj.apiName, { apiName: 'X', type: 'number' });
    await addField(obj.apiName, {
      apiName: 'A',
      type: 'formula',
      settings: { return_type: 'number', formula: 'X__c + 1' },
    });
    await addField(obj.apiName, {
      apiName: 'B',
      type: 'formula',
      settings: { return_type: 'number', formula: 'A__c * 2' },
    });

    const cycle = await check({
      objectApiName: obj.apiName,
      fieldApiName: 'A__c',
      formula: 'B__c + 1',
      returnType: 'number',
    });
    expect(cycle.body).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_CIRCULAR_REFERENCE', params: { path: 'A__c → B__c → A__c' } },
    });

    // A new field that refers to itself.
    const self = await check({
      objectApiName: obj.apiName,
      fieldApiName: 'C__c',
      formula: 'c__c + B__c',
      returnType: 'number',
    });
    expect(self.body).toMatchObject({ ok: false, error: { code: 'FORMULA_CIRCULAR_REFERENCE' } });

    // Without fieldApiName nothing is circular; the formula itself is fine.
    const noSelf = await check({
      objectApiName: obj.apiName,
      formula: 'B__c + 1',
      returnType: 'number',
    });
    expect(noSelf.body).toEqual({ ok: true, references: ['B__c'], resultType: 'number' });
  });

  it('invalid body → 400 VALIDATION_FAILED; unknown object → 404', async () => {
    const bad = await check({ objectApiName: 'Opportunity', formula: '1', returnType: 'money' });
    expect(bad.status).toBe(400);
    expect(fieldErrors(bad.body).map((e) => e.path)).toEqual(['returnType']);
    const extra = await check({
      objectApiName: 'Opportunity',
      formula: '1',
      returnType: 'number',
      blankHandling: 'zero',
    });
    expect(extra.status).toBe(400);
    const missing = await check({ objectApiName: 'Nope__c', formula: '1', returnType: 'number' });
    expect(missing.status).toBe(404);
  });

  it("another tenant's fields are not visible (tenant isolation)", async () => {
    const obj = await createObject();
    await addField(obj.apiName, { apiName: 'Secret', type: 'number' });
    const mine = await check({
      objectApiName: obj.apiName,
      formula: 'Secret__c',
      returnType: 'number',
    });
    expect(mine.body).toMatchObject({ ok: true });
    const other = await check(
      { objectApiName: obj.apiName, formula: 'Secret__c', returnType: 'number' },
      adminB,
    );
    expect(other.status).toBe(404);
  });
});
