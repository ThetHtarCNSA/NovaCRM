import { describe, expect, it } from 'vitest';
import { checkFormulaSyntax, extractFieldReferences, FORMULA_FUNCTIONS } from './check-syntax';

describe('checkFormulaSyntax (stub)', () => {
  it.each([
    'Amount__c * 0.1',
    'IF(Amount__c > 1000, "大口", \'小口\')',
    'Price__c * Quantity__c - Discount__c / 2',
    'AND(Flag__c, NOT(Other__c)) || ISBLANK(Name)',
    'Name & " (" & TEXT(Amount__c) & ")"',
    'a__c <> b__c && c__c <= 3 && d__c >= .5',
    'TODAY()',
    'TRUE',
    '"He said \\"hi\\""',
    '  round( x__c ,  2 )  ',
  ])('accepts %s', (formula) => {
    expect(checkFormulaSyntax(formula).ok).toBe(true);
  });

  it('accepts every documented function (any case)', () => {
    for (const fn of FORMULA_FUNCTIONS) {
      expect(checkFormulaSyntax(`${fn}(1)`).ok).toBe(true);
      expect(checkFormulaSyntax(`${fn.toLowerCase()}(1)`).ok).toBe(true);
    }
  });

  it.each([
    ['', 0, 'empty'],
    ['   ', 0, 'empty'],
    ['IF(a__c, 1, 2', 2, 'not closed'],
    ['a__c)', 4, 'unexpected )'],
    ['"abc', 0, 'not closed'],
    ["1 + 'x", 4, 'not closed'],
    ['FOO(1)', 0, 'unknown function FOO'],
    ['a__c # b__c', 5, 'unexpected character #'],
    ['a__c; b__c', 4, 'unexpected character ;'],
  ])('rejects %j at position %i (%s)', (formula, position, message) => {
    const result = checkFormulaSyntax(formula);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.position).toBe(position);
      expect(result.error.message).toContain(message);
    }
  });

  it('lists field references once, in order, without functions, literals or strings', () => {
    expect(
      extractFieldReferences('IF(ISBLANK(B__c), A__c + b__c, "C__c") & TRUE & Name & null'),
    ).toEqual(['B__c', 'A__c', 'Name']);
  });

  it('returns no references for an invalid formula', () => {
    expect(extractFieldReferences('IF(A__c')).toEqual([]);
  });

  it('a function name followed by spaces and ( is a function call', () => {
    expect(checkFormulaSyntax('ABS  (x__c)')).toEqual({ ok: true, references: ['x__c'] });
  });
});
