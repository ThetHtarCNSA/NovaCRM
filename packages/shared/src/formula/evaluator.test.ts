import { describe, expect, it } from 'vitest';
import { evaluateFormula, type EvaluateFormulaOptions, type FormulaValue } from './evaluator';
import { TEST_FIELDS } from './fields.fixture';
import type { FormulaFieldMeta, FormulaReturnType } from './types';

/** 2026-12-21 15:30 UTC = 2026-12-22 00:30 in Tokyo (the date differs from UTC). */
const NOW = new Date('2026-12-21T15:30:00.000Z');

const RECORD = {
  Name: '株式会社ノヴァ',
  Amount__c: 1000,
  Qty__c: 3,
  Price__c: 2.5,
  Rate__c: 10,
  Score__c: 7,
  Active__c: true,
  Close__c: '2026-12-31',
  Start__c: '2026-12-01',
  Due__c: '2026-12-22T03:00:00.000Z',
  Opened__c: '2026-12-20T15:00:00.000Z',
  Alarm__c: '09:30:00.000',
  Stage__c: 'won',
  Email__c: 'a@example.co.jp',
};

function run(
  formula: string,
  returnType: FormulaReturnType,
  record: Record<string, unknown> = RECORD,
  options: Partial<EvaluateFormulaOptions> = {},
) {
  return evaluateFormula(formula, record, {
    fields: TEST_FIELDS,
    returnType,
    now: NOW,
    ...options,
  });
}

function value(
  formula: string,
  returnType: FormulaReturnType,
  record: Record<string, unknown> = RECORD,
  options: Partial<EvaluateFormulaOptions> = {},
): FormulaValue {
  const result = run(formula, returnType, record, options);
  if (!result.ok) throw new Error(`${formula}: ${result.error.message.en}`);
  return result.value;
}

const num = (formula: string, record?: Record<string, unknown>, decimalPlaces = 4) =>
  value(formula, 'number', record, { decimalPlaces });
const text = (formula: string, record?: Record<string, unknown>) => value(formula, 'text', record);
const bool = (formula: string, record?: Record<string, unknown>) =>
  value(formula, 'checkbox', record);

describe('functions', () => {
  it('IF', () => {
    expect(num('IF(Active__c, 1, 2)')).toBe(1);
    expect(num('IF(NOT(Active__c), 1, 2)')).toBe(2);
    expect(num('IF(NULL, 1, 2)')).toBe(2);
  });

  it('IF is lazy: IF(Qty__c = 0, 0, Amount__c / Qty__c) does not divide by zero', () => {
    expect(num('IF(Qty__c = 0, 0, Amount__c / Qty__c)', { ...RECORD, Qty__c: 0 })).toBe(0);
    expect(num('IF(Qty__c = 0, 0, Amount__c / Qty__c)', { ...RECORD, Qty__c: 4 })).toBe(250);
    expect(num('IF(Qty__c <> 0, Amount__c / Qty__c, 0)', { ...RECORD, Qty__c: 0 })).toBe(0);
  });

  it('AND / OR are lazy (short-circuit)', () => {
    const zero = { ...RECORD, Qty__c: 0 };
    expect(bool('AND(Qty__c <> 0, Amount__c / Qty__c > 1)', zero)).toBe(false);
    expect(bool('OR(Qty__c = 0, Amount__c / Qty__c > 1)', zero)).toBe(true);
    expect(bool('Qty__c <> 0 && Amount__c / Qty__c > 1', zero)).toBe(false);
    expect(bool('Qty__c = 0 || Amount__c / Qty__c > 1', zero)).toBe(true);
    // Without the guard the division is an error.
    expect(run('Amount__c / Qty__c > 1', 'checkbox', zero)).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_DIVIDE_BY_ZERO', position: 10 },
    });
  });

  it('AND / OR / NOT', () => {
    expect(bool('AND(TRUE, TRUE, Active__c)')).toBe(true);
    expect(bool('AND(TRUE, FALSE)')).toBe(false);
    expect(bool('OR(FALSE, FALSE)')).toBe(false);
    expect(bool('OR(FALSE, Active__c)')).toBe(true);
    expect(bool('NOT(FALSE)')).toBe(true);
    expect(bool('NOT(Active__c)')).toBe(false);
  });

  it('ROUND (half away from zero, negative digits)', () => {
    expect(num('ROUND(2.5, 0)')).toBe(3);
    expect(num('ROUND(-2.5, 0)')).toBe(-3);
    expect(num('ROUND(1.005, 2)')).toBe(1.01);
    expect(num('ROUND(1234.5678, 2)')).toBe(1234.57);
    expect(num('ROUND(1250, -2)')).toBe(1300);
    expect(num('ROUND(0.0000001, 2)')).toBe(0);
  });

  it('ABS / FLOOR / CEILING / MOD', () => {
    expect(num('ABS(-3.5)')).toBe(3.5);
    expect(num('FLOOR(2.7)')).toBe(2);
    expect(num('FLOOR(-2.5)')).toBe(-3);
    expect(num('CEILING(2.1)')).toBe(3);
    expect(num('CEILING(-2.5)')).toBe(-2);
    expect(num('MOD(7, 3)')).toBe(1);
    expect(num('MOD(-7, 3)')).toBe(-1);
    expect(num('MOD(5.5, 2)')).toBe(1.5);
    expect(run('MOD(7, Qty__c)', 'number', { Qty__c: 0 })).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_DIVIDE_BY_ZERO', position: 7 },
    });
  });

  it('MAX / MIN', () => {
    expect(num('MAX(1, Qty__c, 2)')).toBe(3);
    expect(num('MIN(1, Qty__c, -2)')).toBe(-2);
    expect(num('MAX(5)')).toBe(5);
  });

  it('TODAY / NOW use the time zone (default Asia/Tokyo)', () => {
    expect(value('TODAY()', 'date')).toBe('2026-12-22');
    expect(value('TODAY()', 'date', RECORD, { timeZone: 'UTC' })).toBe('2026-12-21');
    expect(value('NOW()', 'datetime')).toBe('2026-12-21T15:30:00.000Z');
  });

  it('TEXT', () => {
    expect(text('TEXT(Amount__c)')).toBe('1000');
    expect(text('TEXT(0.1 + 0.2)')).toBe('0.3');
    expect(text('TEXT(-1.5)')).toBe('-1.5');
    expect(text('TEXT(Close__c)')).toBe('2026-12-31');
    // Date/time as wall-clock time in Tokyo.
    expect(text('TEXT(Due__c)')).toBe('2026-12-22 12:00:00');
    expect(text('TEXT(Alarm__c)')).toBe('09:30:00.000');
    expect(text('TEXT(Stage__c)')).toBe('won');
    expect(text('TEXT(Close__c)', {})).toBeNull();
  });

  it('VALUE', () => {
    expect(num('VALUE("12.5")')).toBe(12.5);
    expect(num('VALUE(" -3 ")')).toBe(-3);
    expect(num('VALUE("")')).toBeNull();
    const result = run('1 + VALUE("１２")', 'number');
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'FORMULA_INVALID_NUMBER_TEXT',
        position: 10,
        message: { ja: '11文字目: 「１２」は数値に変換できません。' },
      },
    });
  });

  it('LEN counts characters (code points)', () => {
    expect(num('LEN(Name)')).toBe(7);
    expect(num('LEN("🏢ab")')).toBe(3);
    expect(num('LEN(Email__c)', {})).toBe(0);
  });

  it('UPPER / LOWER', () => {
    expect(text('UPPER("abc株")')).toBe('ABC株');
    expect(text('LOWER("ABC")')).toBe('abc');
  });

  it('LEFT / RIGHT (code points)', () => {
    expect(text('LEFT(Name, 4)')).toBe('株式会社');
    expect(text('RIGHT(Name, 3)')).toBe('ノヴァ');
    expect(text('LEFT("🏢ab", 1)')).toBe('🏢');
    expect(text('LEFT(Name, 0)')).toBeNull();
    expect(text('RIGHT(Name, -1)')).toBeNull();
    expect(text('LEFT(Name, 100)')).toBe('株式会社ノヴァ');
  });

  it('CONTAINS', () => {
    expect(bool('CONTAINS(Name, "会社")')).toBe(true);
    expect(bool('CONTAINS(Name, "x")')).toBe(false);
  });

  it('ISBLANK', () => {
    expect(bool('ISBLANK(Email__c)')).toBe(false);
    expect(bool('ISBLANK(Email__c)', { Email__c: '' })).toBe(true);
    expect(bool('ISBLANK(Close__c)', {})).toBe(true);
    expect(bool('ISBLANK(Stage__c)', {})).toBe(true);
    expect(bool('ISBLANK(Active__c)', {})).toBe(false);
    expect(bool('ISBLANK(NULL)')).toBe(true);
  });

  it('BLANKVALUE is lazy and returns the first value when not blank', () => {
    expect(text('BLANKVALUE(Email__c, "none")')).toBe('a@example.co.jp');
    expect(text('BLANKVALUE(Email__c, "none")', {})).toBe('none');
    // The substitute is not evaluated when not needed.
    expect(num('BLANKVALUE(Qty__c, 1 / 0)')).toBe(3);
  });

  it('ISPICKVAL compares the stored api_name (case-sensitive)', () => {
    expect(bool('ISPICKVAL(Stage__c, "won")')).toBe(true);
    expect(bool('ISPICKVAL(Stage__c, "WON")')).toBe(false);
    expect(bool('ISPICKVAL(Stage__c, "")', {})).toBe(true);
  });

  it('YEAR / MONTH / DAY', () => {
    expect(num('YEAR(Close__c)')).toBe(2026);
    expect(num('MONTH(Close__c)')).toBe(12);
    expect(num('DAY(Close__c)')).toBe(31);
    expect(num('YEAR(Close__c)', {})).toBeNull();
  });
});

describe('operators', () => {
  it('+ - * / on numbers', () => {
    expect(num('1 + 2')).toBe(3);
    expect(num('5 - 7')).toBe(-2);
    expect(num('Price__c * Qty__c')).toBe(7.5);
    expect(num('Amount__c / 8')).toBe(125);
    expect(num('-Qty__c')).toBe(-3);
    expect(num('2 + 3 * 4')).toBe(14);
    expect(num('(2 + 3) * 4')).toBe(20);
  });

  it('/ by zero → FORMULA_DIVIDE_BY_ZERO at the operator', () => {
    expect(run('Amount__c / 0', 'number')).toMatchObject({
      ok: false,
      error: {
        code: 'FORMULA_DIVIDE_BY_ZERO',
        position: 10,
        message: { en: 'Character 11: Division by zero.' },
      },
    });
  });

  it('& and + concatenate text', () => {
    expect(text('Name & "様"')).toBe('株式会社ノヴァ様');
    expect(text('"a" + "b"')).toBe('ab');
    expect(text('Email__c & "!"', {})).toBe('!');
  });

  it('= == <> != compare values (text is case-sensitive; blanks are equal)', () => {
    expect(bool('Qty__c = 3')).toBe(true);
    expect(bool('Qty__c == 4')).toBe(false);
    expect(bool('Qty__c <> 4')).toBe(true);
    expect(bool('Qty__c != 3')).toBe(false);
    expect(bool('Name = "株式会社ノヴァ"')).toBe(true);
    expect(bool('"a" = "A"')).toBe(false);
    expect(bool('Active__c = TRUE')).toBe(true);
    expect(bool('Close__c = Start__c + 30')).toBe(true);
    expect(bool('Email__c = ""', {})).toBe(true);
    expect(bool('Email__c = NULL', {})).toBe(true);
    expect(bool('Close__c <> NULL')).toBe(true);
  });

  it('< > <= >= on numbers, text, dates, date/times and times', () => {
    expect(bool('Qty__c < 4')).toBe(true);
    expect(bool('Qty__c > 4')).toBe(false);
    expect(bool('Qty__c <= 3')).toBe(true);
    expect(bool('Qty__c >= 3.5')).toBe(false);
    expect(bool('"a" < "b"')).toBe(true);
    expect(bool('Start__c < Close__c')).toBe(true);
    expect(bool('Due__c > Opened__c')).toBe(true);
    expect(bool('Alarm__c >= Alarm__c')).toBe(true);
    // Blank never compares (blank-as-blank).
    expect(bool('Close__c < TODAY()', {})).toBe(false);
  });

  it('&& and || on booleans', () => {
    expect(bool('Active__c && Qty__c > 1')).toBe(true);
    expect(bool('Active__c && Qty__c > 5')).toBe(false);
    expect(bool('FALSE || Qty__c > 1')).toBe(true);
    expect(bool('FALSE || FALSE')).toBe(false);
  });
});

describe('date and date/time arithmetic', () => {
  it('date ± number of days, date − date', () => {
    expect(value('Close__c + 7', 'date')).toBe('2027-01-07');
    expect(value('7 + Close__c', 'date')).toBe('2027-01-07');
    expect(value('Close__c - 31', 'date')).toBe('2026-11-30');
    expect(value('Close__c + 1.9', 'date')).toBe('2027-01-01');
    expect(
      value('DATE_TEST__c', 'date', {}, { fields: [{ apiName: 'DATE_TEST__c', type: 'date' }] }),
    ).toBeNull();
    expect(num('Close__c - Start__c')).toBe(30);
    expect(value('TODAY() + 10', 'date')).toBe('2027-01-01');
    // Leap year
    expect(value('Start__c + 1', 'date', { Start__c: '2028-02-28' })).toBe('2028-02-29');
  });

  it('date/time ± days (fractions are hours), date/time − date/time in days', () => {
    expect(value('Due__c + 1', 'datetime')).toBe('2026-12-23T03:00:00.000Z');
    expect(value('Due__c - 0.5', 'datetime')).toBe('2026-12-21T15:00:00.000Z');
    expect(value('1 / 24 + Due__c', 'datetime')).toBe('2026-12-22T04:00:00.000Z');
    expect(num('Due__c - Opened__c')).toBe(1.5);
    expect(num('NOW() - Opened__c', undefined, 4)).toBe(1.0208);
  });

  it('date out of range → FORMULA_DATE_OUT_OF_RANGE', () => {
    expect(run('Close__c + 3000000', 'date')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_DATE_OUT_OF_RANGE' },
    });
  });

  it('a blank date gives a blank result', () => {
    expect(value('Close__c + 1', 'date', {})).toBeNull();
    expect(num('Close__c - Start__c', { Start__c: '2026-01-01' })).toBeNull();
  });
});

describe('blank handling', () => {
  const blankQty = { ...RECORD, Qty__c: null };

  it('zero (default): blank numbers are 0', () => {
    expect(num('Qty__c + 1', blankQty)).toBe(1);
    expect(num('Price__c * Qty__c', blankQty)).toBe(0);
    expect(value('Qty__c + 1', 'number', blankQty, { blankHandling: 'zero' })).toBe(1);
    // Like Salesforce: a number read as zero is not blank.
    expect(bool('ISBLANK(Qty__c)', blankQty)).toBe(false);
    expect(num('BLANKVALUE(Qty__c, 9)', blankQty)).toBe(0);
  });

  it('blank: arithmetic on a blank value is blank', () => {
    const opts = { blankHandling: 'blank' as const, decimalPlaces: 2 };
    expect(value('Qty__c + 1', 'number', blankQty, opts)).toBeNull();
    expect(value('-Qty__c', 'number', blankQty, opts)).toBeNull();
    expect(value('ROUND(Qty__c, 0)', 'number', blankQty, opts)).toBeNull();
    expect(value('MAX(Qty__c, 1)', 'number', blankQty, opts)).toBeNull();
    expect(value('ISBLANK(Qty__c)', 'checkbox', blankQty, opts)).toBe(true);
    expect(value('BLANKVALUE(Qty__c, 9)', 'number', blankQty, opts)).toBe(9);
    expect(value('Qty__c = 0', 'checkbox', blankQty, opts)).toBe(false);
    expect(value('IF(ISBLANK(Qty__c), -1, Qty__c)', 'number', blankQty, opts)).toBe(-1);
  });

  it('missing keys and empty strings are blank too', () => {
    expect(value('Qty__c + 1', 'number', {}, { blankHandling: 'blank' })).toBeNull();
    expect(value('Qty__c + 1', 'number', { Qty__c: '' }, { blankHandling: 'blank' })).toBeNull();
    expect(num('Qty__c + 1', { Qty__c: '' })).toBe(1);
  });

  it('a blank checkbox is FALSE and a checkbox formula is never blank', () => {
    expect(bool('Active__c', {})).toBe(false);
    expect(bool('NULL')).toBe(false);
  });
});

describe('numeric results are rounded to the field decimal places', () => {
  it('0.1 + 0.2 = 0.3 (no floating point noise)', () => {
    expect(value('0.1 + 0.2', 'number', RECORD, { decimalPlaces: 2 })).toBe(0.3);
    expect(value('0.1 + 0.2', 'number', RECORD, { decimalPlaces: 17 })).toBe(0.3);
    expect(bool('0.1 + 0.2 = 0.3')).toBe(true);
    expect(num('1.1 * 3', undefined, 10)).toBe(3.3);
  });

  it('rounds half-up to the decimal places of the field', () => {
    expect(value('10 / 3', 'number', RECORD, { decimalPlaces: 2 })).toBe(3.33);
    expect(value('2 / 3', 'number', RECORD, { decimalPlaces: 0 })).toBe(1);
    expect(value('1.005', 'number', RECORD, { decimalPlaces: 2 })).toBe(1.01);
    expect(value('-1.005', 'number', RECORD, { decimalPlaces: 2 })).toBe(-1.01);
  });

  it('defaults: currency 0 decimals (JPY), number 2', () => {
    expect(value('Amount__c / 3', 'currency')).toBe(333);
    expect(value('Amount__c / 3', 'number')).toBe(333.33);
  });

  it('percent fields are 0.1 inside formulas; a percent formula returns the shown number', () => {
    expect(value('Amount__c * Rate__c', 'currency')).toBe(100);
    expect(value('Rate__c', 'percent')).toBe(10);
    expect(value('Rate__c * 2', 'percent')).toBe(20);
    expect(value('1 / 3', 'percent', RECORD, { decimalPlaces: 1 })).toBe(33.3);
  });
});

describe('formula fields used by other formulas', () => {
  it('evaluates referenced formula fields (rounded like their stored value)', () => {
    expect(num('Total__c + 1')).toBe(8.5);
    expect(text('Label__c & "?"')).toBe('株式会社ノヴァ!?');
    expect(bool('Late__c')).toBe(false);
    expect(bool('Late__c', { Close__c: '2026-12-21' })).toBe(true);
    const fields: FormulaFieldMeta[] = [
      { apiName: 'X__c', type: 'number' },
      {
        apiName: 'Third__c',
        type: 'formula',
        formula: 'X__c / 3',
        returnType: 'number',
        decimalPlaces: 2,
      },
      {
        apiName: 'Pct__c',
        type: 'formula',
        formula: 'X__c / 3',
        returnType: 'percent',
        decimalPlaces: 0,
      },
    ];
    expect(value('Third__c * 3', 'number', { X__c: 1 }, { fields, decimalPlaces: 4 })).toBe(0.99);
    // 33% (rounded when stored) is 0.33 inside formulas.
    expect(value('Pct__c', 'number', { X__c: 1 }, { fields, decimalPlaces: 4 })).toBe(0.33);
  });

  it('a blank numeric formula field is 0 with blank-as-zero, blank otherwise', () => {
    const fields: FormulaFieldMeta[] = [
      { apiName: 'X__c', type: 'number' },
      {
        apiName: 'F__c',
        type: 'formula',
        formula: 'X__c * 2',
        returnType: 'number',
        blankHandling: 'blank',
      },
    ];
    expect(value('F__c + 1', 'number', {}, { fields, blankHandling: 'zero' })).toBe(1);
    expect(value('F__c + 1', 'number', {}, { fields, blankHandling: 'blank' })).toBeNull();
  });

  it('old cyclic data never loops', () => {
    const fields: FormulaFieldMeta[] = [
      { apiName: 'P__c', type: 'formula', formula: 'Q__c + 1', returnType: 'number' },
      { apiName: 'Q__c', type: 'formula', formula: 'P__c + 1', returnType: 'number' },
    ];
    // Terminates; the field being computed reads as blank (here 0) the second time.
    expect(value('P__c', 'number', {}, { fields })).toBe(2);
  });
});

describe('evaluateFormula checks first', () => {
  it('returns the check error for an invalid formula', () => {
    expect(run('Name + 1', 'number')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_OPERAND_TYPE' },
    });
    expect(run('Name', 'number')).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_RETURN_TYPE_MISMATCH' },
    });
  });

  it('values of other types are returned in their stored form', () => {
    expect(value('Alarm__c', 'time')).toBe('09:30:00.000');
    expect(value('Due__c', 'datetime')).toBe('2026-12-22T03:00:00.000Z');
    expect(value('Close__c', 'date')).toBe('2026-12-31');
    expect(value('Name', 'text', {})).toBeNull();
  });
});
