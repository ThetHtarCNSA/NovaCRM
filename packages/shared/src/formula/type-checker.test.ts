import { describe, expect, it } from 'vitest';
import type { FormulaErrorCode } from './errors';
import { TEST_FIELDS } from './fields.fixture';
import { binaryResultType, checkFormula, type CheckFormulaOptions } from './type-checker';
import type { FormulaFieldMeta, FormulaType } from './types';

const check = (formula: string, options: Partial<CheckFormulaOptions> = {}) =>
  checkFormula(formula, { fields: TEST_FIELDS, ...options });

const resultType = (formula: string): FormulaType => {
  const result = check(formula);
  if (!result.ok) throw new Error(result.error.message.en);
  return result.resultType;
};

const errorOf = (formula: string, options: Partial<CheckFormulaOptions> = {}) => {
  const result = check(formula, options);
  if (result.ok) throw new Error(`expected an error for ${formula}`);
  return result.error;
};

describe('field references', () => {
  it.each<[string, FormulaType]>([
    ['Name', 'text'],
    ['Amount__c', 'number'],
    ['Qty__c', 'number'],
    ['Rate__c', 'number'],
    ['Score__c', 'number'],
    ['Active__c', 'boolean'],
    ['Close__c', 'date'],
    ['Due__c', 'datetime'],
    ['Alarm__c', 'time'],
    ['Email__c', 'text'],
    ['Phone__c', 'text'],
    ['Site__c', 'text'],
    ['Memo__c', 'text'],
    ['Code__c', 'text'],
    ['Account__c', 'text'],
    ['Parent__c', 'text'],
    ['Total__c', 'number'],
    ['Label__c', 'text'],
    ['Late__c', 'boolean'],
  ])('%s has type %s', (formula, type) => {
    expect(resultType(formula)).toBe(type);
  });

  it('matches API names ignoring case and returns them as defined', () => {
    const result = check('amount__C + QTY__C + Amount__c');
    expect(result).toMatchObject({ ok: true, references: ['Amount__c', 'Qty__c'] });
  });

  it('unknown field → FORMULA_UNKNOWN_FIELD at the reference', () => {
    expect(errorOf('1 + Missing__c')).toMatchObject({
      code: 'FORMULA_UNKNOWN_FIELD',
      position: 4,
      length: 10,
      message: {
        ja: '5文字目: 項目「Missing__c」は存在しません。',
        en: 'Character 5: Unknown field Missing__c.',
      },
    });
  });

  it.each(['Tags__c', 'Location__c', 'Secret__c', 'Notes__c', 'Body__c', 'Ext__c'])(
    '%s cannot be used in formulas → FORMULA_FIELD_NOT_ALLOWED',
    (name) => {
      expect(errorOf(`ISBLANK(${name})`)).toMatchObject({
        code: 'FORMULA_FIELD_NOT_ALLOWED',
        position: 8,
      });
    },
  );

  it('names the field type in both languages', () => {
    expect(errorOf('Tags__c').message).toEqual({
      ja: '1文字目: 項目「Tags__c」（選択リスト (複数選択)）は数式で使用できません。',
      en: 'Character 1: Field Tags__c (Picklist (Multi-Select)) cannot be used in formulas.',
    });
  });

  it('picklist fields only inside ISPICKVAL, TEXT and ISBLANK', () => {
    expect(check('ISPICKVAL(Stage__c, "won")').ok).toBe(true);
    expect(check('TEXT(Stage__c) & "!"').ok).toBe(true);
    expect(check('ISBLANK(Stage__c)').ok).toBe(true);
    for (const formula of [
      'Stage__c',
      'Stage__c = "won"',
      'IF(TRUE, Stage__c, "x")',
      'LEN(Stage__c)',
    ]) {
      expect(errorOf(formula).code).toBe('FORMULA_PICKLIST_NOT_ALLOWED');
    }
    expect(errorOf('ISPICKVAL(Name, "x")').code).toBe('FORMULA_ARG_TYPE');
  });
});

describe('functions: argument count, argument types and result type', () => {
  it.each<[string, FormulaType]>([
    ['IF(Active__c, 1, 2)', 'number'],
    ['IF(Active__c, "a", NULL)', 'text'],
    ['IF(Active__c, NULL, Close__c)', 'date'],
    ['AND(Active__c, TRUE, Qty__c > 1)', 'boolean'],
    ['OR(Active__c)', 'boolean'],
    ['NOT(Active__c)', 'boolean'],
    ['ROUND(Price__c, 1)', 'number'],
    ['ABS(-1)', 'number'],
    ['MAX(1, Qty__c, Amount__c)', 'number'],
    ['MIN(1)', 'number'],
    ['MOD(7, 2)', 'number'],
    ['FLOOR(1.5)', 'number'],
    ['CEILING(1.5)', 'number'],
    ['TODAY()', 'date'],
    ['NOW()', 'datetime'],
    ['TEXT(Amount__c)', 'text'],
    ['TEXT(Close__c)', 'text'],
    ['TEXT(Due__c)', 'text'],
    ['TEXT(Alarm__c)', 'text'],
    ['TEXT(Stage__c)', 'text'],
    ['VALUE("12")', 'number'],
    ['LEN(Name)', 'number'],
    ['UPPER(Name)', 'text'],
    ['LOWER(Name)', 'text'],
    ['LEFT(Name, 2)', 'text'],
    ['RIGHT(Name, 2)', 'text'],
    ['CONTAINS(Name, "株")', 'boolean'],
    ['ISBLANK(Close__c)', 'boolean'],
    ['BLANKVALUE(Amount__c, 0)', 'number'],
    ['BLANKVALUE(NULL, Name)', 'text'],
    ['ISPICKVAL(Stage__c, "won")', 'boolean'],
    ['YEAR(Close__c)', 'number'],
    ['MONTH(TODAY())', 'number'],
    ['DAY(Close__c + 1)', 'number'],
  ])('%s → %s', (formula, type) => {
    expect(resultType(formula)).toBe(type);
  });

  it.each<[string, string, string]>([
    ['IF(TRUE, 1)', '3 個', '3 arguments'],
    ['NOT(TRUE, FALSE)', '1 個', '1 argument'],
    ['TODAY(1)', '0 個', '0 arguments'],
    ['ROUND(1)', '2 個', '2 arguments'],
    ['AND()', '1 個以上', 'at least 1 argument'],
    ['MAX()', '1 個以上', 'at least 1 argument'],
  ])('%s → FORMULA_ARG_COUNT (%s)', (formula, ja, en) => {
    const error = errorOf(formula);
    expect(error).toMatchObject({ code: 'FORMULA_ARG_COUNT', position: 0, length: formula.length });
    expect(error.message.ja).toContain(`には ${ja}の引数が必要ですが`);
    expect(error.message.en).toContain(`expects ${en} but got`);
  });

  it('FORMULA_ARG_COUNT message', () => {
    expect(errorOf('IF(TRUE, 1)').message).toEqual({
      ja: '1文字目: 関数 IF には 3 個の引数が必要ですが、2 個指定されています。',
      en: 'Character 1: IF expects 3 arguments but got 2.',
    });
  });

  it.each<[string, number, number]>([
    ['IF(Qty__c, 1, 2)', 1, 3],
    ['IF(TRUE, 1, "a")', 3, 12],
    ['IF(TRUE, NULL, 1) + IF(TRUE, "a", 1)', 3, 34],
    ['AND(TRUE, 1)', 2, 10],
    ['ROUND("1", 2)', 1, 6],
    ['ABS(Name)', 1, 4],
    ['MAX(1, Close__c)', 2, 7],
    ['TEXT(Active__c)', 1, 5],
    ['TEXT(Name)', 1, 5],
    ['VALUE(1)', 1, 6],
    ['LEN(Qty__c)', 1, 4],
    ['LEFT(Name, "2")', 2, 11],
    ['CONTAINS(Name, 1)', 2, 15],
    ['BLANKVALUE(Amount__c, "0")', 2, 22],
    ['ISPICKVAL(Stage__c, 1)', 2, 20],
    ['YEAR(Due__c)', 1, 5],
    ['DAY("2026-01-01")', 1, 4],
  ])('%s → FORMULA_ARG_TYPE for argument %i', (formula, index, position) => {
    expect(errorOf(formula)).toMatchObject({
      code: 'FORMULA_ARG_TYPE',
      position,
      params: expect.objectContaining({ index }) as unknown,
    });
  });

  it('FORMULA_ARG_TYPE message names expected and actual types', () => {
    expect(errorOf('ABS(Name)').message).toEqual({
      ja: '5文字目: 関数 ABS の 1 番目の引数には数値を指定してください（指定された型: テキスト）。',
      en: 'Character 5: Argument 1 of ABS must be Number (got Text).',
    });
    expect(errorOf('TEXT(Active__c)').message.en).toBe(
      'Character 6: Argument 1 of TEXT must be Number or Date or Date/Time or Time or Picklist (got Checkbox (TRUE/FALSE)).',
    );
  });
});

describe('operators', () => {
  it.each<[string, FormulaType, FormulaType, FormulaType | undefined]>([
    ['+', 'number', 'number', 'number'],
    ['+', 'text', 'text', 'text'],
    ['+', 'date', 'number', 'date'],
    ['+', 'number', 'date', 'date'],
    ['+', 'datetime', 'number', 'datetime'],
    ['+', 'number', 'datetime', 'datetime'],
    ['+', 'date', 'date', undefined],
    ['+', 'text', 'number', undefined],
    ['+', 'null', 'date', 'date'],
    ['-', 'number', 'number', 'number'],
    ['-', 'date', 'number', 'date'],
    ['-', 'date', 'date', 'number'],
    ['-', 'datetime', 'number', 'datetime'],
    ['-', 'datetime', 'datetime', 'number'],
    ['-', 'number', 'date', undefined],
    ['-', 'date', 'datetime', undefined],
    ['-', 'text', 'text', undefined],
    ['*', 'number', 'number', 'number'],
    ['*', 'date', 'number', undefined],
    ['/', 'number', 'number', 'number'],
    ['/', 'number', 'text', undefined],
    ['&', 'text', 'text', 'text'],
    ['&', 'text', 'null', 'text'],
    ['&', 'text', 'number', undefined],
    ['=', 'number', 'number', 'boolean'],
    ['=', 'boolean', 'boolean', 'boolean'],
    ['=', 'text', 'null', 'boolean'],
    ['=', 'text', 'number', undefined],
    ['<>', 'date', 'date', 'boolean'],
    ['<>', 'date', 'datetime', undefined],
    ['<', 'number', 'number', 'boolean'],
    ['<', 'boolean', 'boolean', undefined],
    ['>', 'text', 'text', 'boolean'],
    ['<=', 'time', 'time', 'boolean'],
    ['>=', 'datetime', 'datetime', 'boolean'],
    ['&&', 'boolean', 'boolean', 'boolean'],
    ['&&', 'boolean', 'number', undefined],
    ['||', 'boolean', 'null', 'boolean'],
    ['||', 'text', 'boolean', undefined],
  ])('%s with %s and %s → %s', (operator, left, right, expected) => {
    expect(binaryResultType(operator as never, left, right)).toBe(expected);
  });

  it('wrong operand types → FORMULA_OPERAND_TYPE at the operator', () => {
    expect(errorOf('Name + 1')).toMatchObject({
      code: 'FORMULA_OPERAND_TYPE',
      position: 5,
      length: 1,
      message: {
        ja: '6文字目: 演算子 + はテキストと数値には使用できません。',
        en: 'Character 6: Operator + cannot be used with Text and Number.',
      },
    });
    expect(errorOf('Qty__c != "1"')).toMatchObject({ position: 7, length: 2 });
    expect(errorOf('Close__c - Due__c').code).toBe('FORMULA_OPERAND_TYPE');
  });

  it('unary minus needs a number → FORMULA_UNARY_OPERAND_TYPE', () => {
    expect(errorOf('1 + -Name')).toMatchObject({
      code: 'FORMULA_UNARY_OPERAND_TYPE',
      position: 4,
      message: { en: 'Character 5: Operator - cannot be used with Text.' },
    });
  });
});

describe('return type', () => {
  it.each([
    ['Qty__c * 2', 'number'],
    ['Qty__c * 2', 'currency'],
    ['Rate__c', 'percent'],
    ['Name', 'text'],
    ['Active__c', 'checkbox'],
    ['Close__c + 7', 'date'],
    ['NOW()', 'datetime'],
    ['Alarm__c', 'time'],
    ['NULL', 'date'],
  ] as const)('%s fits %s', (formula, returnType) => {
    expect(check(formula, { returnType }).ok).toBe(true);
  });

  it('mismatch → FORMULA_RETURN_TYPE_MISMATCH over the whole formula', () => {
    expect(errorOf('Qty__c * 2', { returnType: 'text' })).toMatchObject({
      code: 'FORMULA_RETURN_TYPE_MISMATCH',
      position: 0,
      length: 10,
      message: {
        ja: '数式の結果は数値ですが、戻り値のデータ型はテキストです。',
        en: 'The formula returns Number, but the return type is Text.',
      },
    });
    expect(errorOf('Close__c', { returnType: 'datetime' }).code).toBe(
      'FORMULA_RETURN_TYPE_MISMATCH',
    );
    expect(errorOf('1 = 1', { returnType: 'number' }).code).toBe('FORMULA_RETURN_TYPE_MISMATCH');
  });
});

describe('circular references', () => {
  const formula = (apiName: string, text: string): FormulaFieldMeta => ({
    apiName,
    type: 'formula',
    formula: text,
    returnType: 'number',
  });
  const fields: FormulaFieldMeta[] = [
    { apiName: 'X__c', type: 'number' },
    formula('A__c', 'X__c + 1'),
    formula('B__c', 'A__c * 2'),
    formula('C__c', 'B__c + A__c'),
    formula('D__c', 'X__c'),
  ];
  const checkAs = (self: string, text: string, list = fields) =>
    checkFormula(text, { fields: list, selfApiName: self, returnType: 'number' });

  it('a formula cannot refer to itself (even before it exists)', () => {
    const result = checkAs('New__c', '1 + new__C');
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'FORMULA_CIRCULAR_REFERENCE',
        position: 4,
        length: 6,
        params: { name: 'New__c', path: 'New__c → New__c' },
      },
    });
  });

  it('A → B → A (two formula fields)', () => {
    const result = checkAs('A__c', 'B__c + 1');
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_CIRCULAR_REFERENCE', params: { path: 'A__c → B__c → A__c' } },
    });
    if (!result.ok) {
      expect(result.error.message).toEqual({
        ja: '1文字目: 項目「B__c」を通して循環参照になっています（A__c → B__c → A__c）。',
        en: 'Character 1: Circular reference through field B__c (A__c → B__c → A__c).',
      });
    }
  });

  it('A → C → B → A (three formula fields), pointing at the reference that loops', () => {
    const result = checkAs('A__c', 'X__c + c__c');
    expect(result).toMatchObject({
      ok: false,
      error: { position: 7, params: { name: 'C__c', path: 'A__c → C__c → B__c → A__c' } },
    });
  });

  it('shared dependencies are not cycles (diamond)', () => {
    // E uses B and C; both use A: no cycle.
    expect(checkAs('E__c', 'B__c + C__c + A__c + D__c').ok).toBe(true);
    // Changing A so it no longer loops is fine, its old formula is ignored.
    expect(checkAs('A__c', 'X__c * 3').ok).toBe(true);
    expect(checkAs('D__c', 'A__c + B__c + C__c').ok).toBe(true);
  });

  it('cycles among other fields that do not reach this field are not reported', () => {
    const broken = [...fields, formula('P__c', 'Q__c'), formula('Q__c', 'P__c')];
    expect(checkAs('New__c', 'P__c + 1', broken).ok).toBe(true);
  });

  it('formulas of other fields that do not parse have no references', () => {
    const list = [...fields, formula('Bad__c', 'IF(')];
    expect(checkAs('A__c', 'Bad__c', list).ok).toBe(true);
  });
});

describe('every error code has messages in both languages', () => {
  it.each<[string, FormulaErrorCode, Partial<CheckFormulaOptions>?]>([
    ['', 'FORMULA_EMPTY'],
    ['1'.repeat(3901), 'FORMULA_TOO_COMPLEX'],
    ['１（', 'FORMULA_UNEXPECTED_CHARACTER'],
    ['IF（', 'FORMULA_FULLWIDTH_CHARACTER'],
    ['"a', 'FORMULA_UNCLOSED_STRING'],
    ['(1', 'FORMULA_UNCLOSED_PAREN'],
    [')', 'FORMULA_UNEXPECTED_TOKEN'],
    ['1 *', 'FORMULA_UNEXPECTED_END'],
    ['(1 1)', 'FORMULA_EXPECTED_TOKEN'],
    ['NOPE()', 'FORMULA_UNKNOWN_FUNCTION'],
    ['Nope__c', 'FORMULA_UNKNOWN_FIELD'],
    ['Tags__c', 'FORMULA_FIELD_NOT_ALLOWED'],
    ['Stage__c', 'FORMULA_PICKLIST_NOT_ALLOWED'],
    ['NOT()', 'FORMULA_ARG_COUNT'],
    ['NOT(1)', 'FORMULA_ARG_TYPE'],
    ['1 & 1', 'FORMULA_OPERAND_TYPE'],
    ['-"a"', 'FORMULA_UNARY_OPERAND_TYPE'],
    ['1', 'FORMULA_RETURN_TYPE_MISMATCH', { returnType: 'text' }],
    ['Me__c', 'FORMULA_CIRCULAR_REFERENCE', { selfApiName: 'Me__c' }],
  ])('%j → %s', (formula, code, options) => {
    const error = errorOf(formula, options);
    expect(error.code).toBe(code);
    expect(error.message.ja).not.toMatch(/\{\w+\}/);
    expect(error.message.en).not.toMatch(/\{\w+\}/);
    expect(error.message.ja).not.toBe(error.message.en);
  });
});
