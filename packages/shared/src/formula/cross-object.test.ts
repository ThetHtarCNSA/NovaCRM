import { describe, expect, it } from 'vitest';
import { evaluateFormula, type EvaluateFormulaOptions } from './evaluator';
import { TEST_FIELDS } from './fields.fixture';
import { checkFormula } from './type-checker';
import {
  type FormulaFieldMeta,
  type FormulaReturnType,
  type FormulaSchema,
  relationshipNameOf,
} from './types';

/**
 * Cross-object references (Milestone 5-C): `Company__r.Owner__r.Name`,
 * standard relationships (`Account.Name`), the 5-level limit (through other
 * formula fields too), cycles across objects, and evaluation with parent
 * records (missing parents are blank, runtime errors stay errors).
 */

const OBJECTS: Record<string, FormulaFieldMeta[]> = {
  Deal__c: [
    { apiName: 'Name', type: 'text' },
    { apiName: 'Amount__c', type: 'currency', decimalPlaces: 0 },
    { apiName: 'Company__c', type: 'lookup', relatedObject: 'Company__c' },
    {
      apiName: 'Echo__c',
      type: 'formula',
      formula: 'Company__r.Rank__c',
      returnType: 'number',
      decimalPlaces: 0,
    },
  ],
  Company__c: [
    { apiName: 'Name', type: 'text' },
    { apiName: 'Rank__c', type: 'number', decimalPlaces: 0 },
    { apiName: 'Share__c', type: 'percent', decimalPlaces: 2 },
    { apiName: 'Status__c', type: 'picklist' },
    { apiName: 'Secret__c', type: 'encrypted_text' },
    { apiName: 'Founded__c', type: 'date' },
    { apiName: 'Listed__c', type: 'checkbox' },
    { apiName: 'Parent__c', type: 'lookup', relatedObject: 'Company__c' },
    { apiName: 'Owner__c', type: 'master_detail', relatedObject: 'Person__c' },
    { apiName: 'Main_Deal__c', type: 'lookup', relatedObject: 'Deal__c' },
    {
      apiName: 'Score__c',
      type: 'formula',
      formula: 'Rank__c * 10',
      returnType: 'number',
      decimalPlaces: 0,
    },
    {
      apiName: 'Label__c',
      type: 'formula',
      formula: 'Name & " (" & Owner__r.Name & ")"',
      returnType: 'text',
    },
    {
      apiName: 'Deep__c',
      type: 'formula',
      formula: 'Parent__r.Parent__r.Parent__r.Parent__r.Name',
      returnType: 'text',
    },
    {
      apiName: 'Deeper__c',
      type: 'formula',
      formula: 'Parent__r.Deep__c',
      returnType: 'text',
    },
    {
      apiName: 'Back__c',
      type: 'formula',
      formula: 'Main_Deal__r.Echo__c',
      returnType: 'number',
      decimalPlaces: 0,
    },
  ],
  Person__c: [
    { apiName: 'Name', type: 'text' },
    { apiName: 'Manager__c', type: 'lookup', relatedObject: 'Person__c' },
  ],
  Contact: [
    { apiName: 'Name', type: 'text' },
    { apiName: 'Account', type: 'lookup', relatedObject: 'Account' },
  ],
  Account: [{ apiName: 'Name', type: 'text' }],
};

const SCHEMA: FormulaSchema = {
  fieldsOf: (name) =>
    Object.entries(OBJECTS).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1],
};

function check(formula: string, returnType: FormulaReturnType = 'text', object = 'Deal__c') {
  return checkFormula(formula, {
    fields: OBJECTS[object]!,
    objectApiName: object,
    schema: SCHEMA,
    returnType,
  });
}

describe('relationshipNameOf', () => {
  it('custom __c → __r, standard keeps its name, other types none', () => {
    expect(relationshipNameOf({ apiName: 'Company__c', type: 'lookup' })).toBe('Company__r');
    expect(relationshipNameOf({ apiName: 'Owner__C', type: 'master_detail' })).toBe('Owner__r');
    expect(relationshipNameOf({ apiName: 'Account', type: 'lookup' })).toBe('Account');
    expect(relationshipNameOf({ apiName: 'Name', type: 'text' })).toBeNull();
  });
});

describe('type checker: cross-object references', () => {
  it('resolves parent fields (any case) and reports the canonical paths', () => {
    const result = check('company__R.name & Company__r.Owner__r.Name');
    expect(result).toMatchObject({
      ok: true,
      resultType: 'text',
      references: ['Company__r.Name', 'Company__r.Owner__r.Name'],
    });
  });

  it('standard relationships use the field name (Contact.Account → Account.Name)', () => {
    expect(check('Account.Name', 'text', 'Contact')).toMatchObject({
      ok: true,
      references: ['Account.Name'],
    });
  });

  it('a lookup field alone is the related record id (text)', () => {
    expect(check('Company__c')).toMatchObject({ ok: true, resultType: 'text' });
  });

  it('uses the field types of the parent object', () => {
    expect(check('Company__r.Rank__c + 1', 'number')).toMatchObject({ ok: true });
    expect(check('Company__r.Founded__c + 1', 'date')).toMatchObject({ ok: true });
    expect(check('Company__r.Listed__c', 'checkbox')).toMatchObject({ ok: true });
    expect(check('Company__r.Score__c', 'number')).toMatchObject({ ok: true });
    expect(check('Company__r.Rank__c', 'text')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_RETURN_TYPE_MISMATCH' },
    });
  });

  it('Account__c.Name: tells to use the relationship name', () => {
    expect(check('1 & Company__c.Name')).toMatchObject({
      ok: false,
      error: {
        code: 'FORMULA_RELATIONSHIP_NAME_REQUIRED',
        position: 4,
        length: 15,
        params: { name: 'Company__c', expected: 'Company__r' },
      },
    });
  });

  it('unknown relationship / unknown field of the parent', () => {
    expect(check('Nope__r.Name')).toMatchObject({
      ok: false,
      error: {
        code: 'FORMULA_UNKNOWN_RELATIONSHIP',
        params: { name: 'Nope__r', object: 'Deal__c' },
      },
    });
    expect(check('Company__r.Nope__r.Name')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_UNKNOWN_RELATIONSHIP', params: { object: 'Company__c' } },
    });
    expect(check('Company__r.Nope__c')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_UNKNOWN_FIELD', params: { name: 'Company__r.Nope__c' } },
    });
    // A text field is not a relationship.
    expect(check('Name.Foo')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_UNKNOWN_RELATIONSHIP' },
    });
  });

  it('without a schema, references across relationships are unknown', () => {
    expect(checkFormula('Account__r.Name', { fields: TEST_FIELDS })).toMatchObject({
      ok: false,
      error: {
        code: 'FORMULA_UNKNOWN_RELATIONSHIP',
        params: { object: { ja: 'このオブジェクト', en: 'this object' } },
      },
    });
  });

  it('parent field types formulas cannot use, and picklists outside ISPICKVAL / TEXT', () => {
    expect(check('Company__r.Secret__c')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_FIELD_NOT_ALLOWED', params: { name: 'Company__r.Secret__c' } },
    });
    expect(check('TEXT(Company__r.Status__c)')).toMatchObject({ ok: true });
    expect(check('ISPICKVAL(Company__r.Status__c, "gold")', 'checkbox')).toMatchObject({
      ok: true,
    });
    expect(check('Company__r.Status__c')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_PICKLIST_NOT_ALLOWED' },
    });
  });

  it('at most 5 relationship levels', () => {
    const five = 'Company__r.Parent__r.Parent__r.Parent__r.Parent__r.Name';
    expect(check(five)).toMatchObject({ ok: true });
    const six = 'Company__r.Parent__r.Parent__r.Parent__r.Parent__r.Parent__r.Name';
    expect(check(`"x" & ${six}`)).toMatchObject({
      ok: false,
      error: {
        code: 'FORMULA_RELATIONSHIP_TOO_DEEP',
        position: 6,
        params: { max: 5, name: six },
      },
    });
  });

  it('the 5 levels include the levels of the formula fields used', () => {
    // Deep__c spans 4 levels: 1 + 4 = 5.
    expect(check('Company__r.Deep__c')).toMatchObject({ ok: true });
    // Deeper__c spans 5 levels: 1 + 5 = 6.
    expect(check('Company__r.Deeper__c')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_RELATIONSHIP_TOO_DEEP' },
    });
    // On the object itself, Deeper__c is fine (5).
    expect(check('Deeper__c', 'text', 'Company__c')).toMatchObject({ ok: true });
  });

  it('detects circular references across objects', () => {
    // Deal.Echo__c → Company.Back__c → Deal.Echo__c
    const result = checkFormula('Company__r.Back__c + 1', {
      fields: OBJECTS.Deal__c!,
      objectApiName: 'Deal__c',
      schema: SCHEMA,
      selfApiName: 'Echo__c',
      returnType: 'number',
    });
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'FORMULA_CIRCULAR_REFERENCE',
        position: 0,
        params: { name: 'Company__r.Back__c', path: 'Echo__c → Company__c.Back__c → Echo__c' },
      },
    });
    // The same formula on another field is fine.
    expect(
      checkFormula('Company__r.Back__c + 1', {
        fields: OBJECTS.Deal__c!,
        objectApiName: 'Deal__c',
        schema: SCHEMA,
        selfApiName: 'Other__c',
        returnType: 'number',
      }),
    ).toMatchObject({ ok: true });
  });
});

// --- evaluation ------------------------------------------------------------------------

const DEAL = { Name: '商談A', Amount__c: '1000', Company__c: 'c1' };

const PARENTS: Record<string, Record<string, unknown>> = {
  Company__c: {
    Name: 'ノヴァ',
    Rank__c: '3',
    Share__c: '25',
    Owner__c: 'p1',
    Parent__c: 'c0',
    Founded__c: '2020-04-01',
    Listed__c: true,
  },
  'Company__c.Owner__c': { Name: '山田' },
  'Company__c.Parent__c': { Name: 'ノヴァHD', Rank__c: '0' },
};

function evaluate(
  formula: string,
  returnType: FormulaReturnType,
  options: Partial<EvaluateFormulaOptions> = {},
  record: Record<string, unknown> = DEAL,
  parents: Record<string, Record<string, unknown>> = PARENTS,
) {
  return evaluateFormula(formula, record, {
    fields: OBJECTS.Deal__c!,
    objectApiName: 'Deal__c',
    schema: SCHEMA,
    returnType,
    parentRecord: (path) => parents[path.join('.')] ?? null,
    ...options,
  });
}

describe('evaluator: cross-object references', () => {
  it('reads parent and grandparent fields', () => {
    expect(evaluate('Company__r.Name & "/" & Company__r.Owner__r.Name', 'text')).toEqual({
      ok: true,
      value: 'ノヴァ/山田',
    });
    expect(evaluate('YEAR(Company__r.Founded__c)', 'number')).toEqual({ ok: true, value: 2020 });
    expect(evaluate('Company__r.Listed__c', 'checkbox')).toEqual({ ok: true, value: true });
  });

  it('percent fields of the parent are read as fractions', () => {
    expect(evaluate('Amount__c * Company__r.Share__c', 'currency')).toEqual({
      ok: true,
      value: 250,
    });
  });

  it('formula fields of the parent are computed on the parent record', () => {
    expect(evaluate('Company__r.Score__c + 1', 'number')).toEqual({ ok: true, value: 31 });
    // Label__c uses Owner__r relative to the company.
    expect(evaluate('Company__r.Label__c', 'text')).toEqual({ ok: true, value: 'ノヴァ (山田)' });
    // Same-object formula that itself goes to the parent.
    expect(evaluate('Echo__c * 2', 'number')).toEqual({ ok: true, value: 6 });
  });

  it('reads every parent once per evaluation', () => {
    const calls: string[] = [];
    const result = evaluateFormula(
      'Company__r.Name & Company__r.Name & Company__r.Label__c',
      DEAL,
      {
        fields: OBJECTS.Deal__c!,
        objectApiName: 'Deal__c',
        schema: SCHEMA,
        returnType: 'text',
        parentRecord: (path) => {
          calls.push(path.join('.'));
          return PARENTS[path.join('.')] ?? null;
        },
      },
    );
    expect(result.ok).toBe(true);
    expect(calls).toEqual(['Company__c', 'Company__c.Owner__c']);
  });

  it('a missing parent (blank lookup, deleted record) makes its fields blank', () => {
    const noParents = {};
    expect(evaluate('ISBLANK(Company__r.Name)', 'checkbox', {}, DEAL, noParents)).toEqual({
      ok: true,
      value: true,
    });
    expect(evaluate('Company__r.Listed__c', 'checkbox', {}, DEAL, noParents)).toEqual({
      ok: true,
      value: false,
    });
    expect(evaluate('Company__r.Owner__r.Name', 'text', {}, { Name: 'x' })).toEqual({
      ok: true,
      value: null,
    });
  });

  it('blank handling applies to blank parent numbers', () => {
    const noParents = {};
    expect(evaluate('Company__r.Rank__c + 1', 'number', {}, DEAL, noParents)).toEqual({
      ok: true,
      value: 1,
    });
    expect(
      evaluate('Company__r.Rank__c + 1', 'number', { blankHandling: 'blank' }, DEAL, noParents),
    ).toEqual({ ok: true, value: null });
  });

  it('runtime errors in parent values are errors of the formula (#Error!)', () => {
    expect(evaluate('Amount__c / Company__r.Parent__r.Rank__c', 'number')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_DIVIDE_BY_ZERO' },
    });
  });

  it('numeric results are rounded half up to the decimal places (1.005 → 1.01)', () => {
    expect(evaluate('1.005', 'number', { decimalPlaces: 2 })).toEqual({ ok: true, value: 1.01 });
    expect(evaluate('-1.005', 'number', { decimalPlaces: 2 })).toEqual({ ok: true, value: -1.01 });
    expect(evaluate('2.5', 'currency')).toEqual({ ok: true, value: 3 });
  });
});
