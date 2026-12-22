import { describe, expect, it } from 'vitest';
import { FIELD_LIMITS } from '../field-types';
import { checkFormulaSyntax, extractFieldReferences, FORMULA_FUNCTIONS } from './check-syntax';
import type { FormulaErrorCode } from './errors';
import { parseFormula } from './parser';

/** Tokenizer + parser: valid syntax, errors with code-point positions, references. */
describe('checkFormulaSyntax', () => {
  it.each([
    'Amount__c * 0.1',
    'IF(Amount__c > 1000, "大口", \'小口\')',
    'Price__c * Quantity__c - Discount__c / 2',
    'AND(Flag__c, NOT(Other__c)) || ISBLANK(Name)',
    'Name & " (" & TEXT(Amount__c) & ")"',
    'a__c <> b__c && c__c <= 3 && d__c >= .5',
    'a__c != b__c || a__c == b__c',
    'TODAY()',
    'TRUE',
    'null',
    '"He said \\"hi\\""',
    '  round( x__c ,  2 )  ',
    '-(-x__c)',
    '"（株）ノヴァ"',
  ])('accepts %s', (formula) => {
    expect(checkFormulaSyntax(formula).ok).toBe(true);
  });

  it('accepts every documented function (any case)', () => {
    expect(FORMULA_FUNCTIONS).toHaveLength(27);
    for (const fn of FORMULA_FUNCTIONS) {
      expect(checkFormulaSyntax(`${fn}(1)`).ok).toBe(true);
      expect(checkFormulaSyntax(`${fn.toLowerCase()}(1)`).ok).toBe(true);
    }
  });

  it.each<[string, number, FormulaErrorCode, number]>([
    ['', 0, 'FORMULA_EMPTY', 0],
    ['   ', 0, 'FORMULA_EMPTY', 0],
    ['IF(a__c, 1, 2', 2, 'FORMULA_UNCLOSED_PAREN', 1],
    ['(1 + 2', 0, 'FORMULA_UNCLOSED_PAREN', 1],
    ['a__c)', 4, 'FORMULA_UNEXPECTED_TOKEN', 1],
    ['"abc', 0, 'FORMULA_UNCLOSED_STRING', 1],
    ["1 + 'x", 4, 'FORMULA_UNCLOSED_STRING', 1],
    ['FOO(1)', 0, 'FORMULA_UNKNOWN_FUNCTION', 3],
    ['a__c # b__c', 5, 'FORMULA_UNEXPECTED_CHARACTER', 1],
    ['a__c; b__c', 4, 'FORMULA_UNEXPECTED_CHARACTER', 1],
    ['1 +', 3, 'FORMULA_UNEXPECTED_END', 0],
    ['a__c b__c', 5, 'FORMULA_UNEXPECTED_TOKEN', 4],
    ['* 2', 0, 'FORMULA_UNEXPECTED_TOKEN', 1],
    ['+2', 0, 'FORMULA_UNEXPECTED_TOKEN', 1],
    ['(1 2)', 3, 'FORMULA_EXPECTED_TOKEN', 1],
    ['IF(a__c 1)', 8, 'FORMULA_EXPECTED_TOKEN', 1],
    ['MAX(1,)', 6, 'FORMULA_UNEXPECTED_TOKEN', 1],
  ])('rejects %j at position %i with %s', (formula, position, code, length) => {
    const result = checkFormulaSyntax(formula);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({ code, position, length });
    }
  });

  it('counts positions in code points (Japanese text and emoji count as one)', () => {
    // 株式会社 = 4 code points; 🏢 is 2 UTF-16 units but 1 code point.
    const result = checkFormulaSyntax('"株式会社🏢" & # ');
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_UNEXPECTED_CHARACTER', position: 10 },
    });
    if (!result.ok) {
      expect(result.error.message.ja).toBe('11文字目: 使用できない文字「#」があります。');
      expect(result.error.message.en).toBe('Character 11: Unexpected character "#".');
    }
    // Positions of AST nodes are code points too.
    const parsed = parseFormula('"日本" & Name');
    expect(parsed.ok && parsed.ast.kind === 'binary' && parsed.ast.right.start).toBe(7);
  });

  it.each([
    ['（', '('],
    ['）', ')'],
    ['＝', '='],
    ['＋', '+'],
    ['－', '-'],
    ['＊', '*'],
    ['／', '/'],
    ['＆', '&'],
    ['“', '"'],
    ['”', '"'],
    ['‘', "'"],
    ['’', "'"],
    ['，', ','],
  ])('full-width %s outside a string → FORMULA_FULLWIDTH_CHARACTER (%s)', (fw, hw) => {
    const result = checkFormulaSyntax(`IF${fw}`);
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_FULLWIDTH_CHARACTER', position: 2, length: 1 },
    });
    if (!result.ok) {
      expect(result.error.message.ja).toBe(`3文字目: 半角で入力してください（${fw} → ${hw}）`);
      expect(result.error.message.en).toBe(
        `Character 3: Use half-width characters (${fw} → ${hw})`,
      );
    }
  });

  it('the message matches the specification for （', () => {
    const result = checkFormulaSyntax('IF（a__c, 1, 2)');
    expect(!result.ok && result.error.message).toEqual({
      ja: '3文字目: 半角で入力してください（（ → (）',
      en: 'Character 3: Use half-width characters (（ → ()',
    });
  });

  it('full-width characters inside a string are text, not errors', () => {
    expect(checkFormulaSyntax('"（株）＝“見積”，１"').ok).toBe(true);
  });

  it(`more than ${FIELD_LIMITS.formulaMaxLength} characters → FORMULA_TOO_COMPLEX`, () => {
    const max = '1'.repeat(FIELD_LIMITS.formulaMaxLength);
    expect(checkFormulaSyntax(max).ok).toBe(true);
    const result = checkFormulaSyntax(`${max}1`);
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_TOO_COMPLEX', position: FIELD_LIMITS.formulaMaxLength },
    });
    if (!result.ok) expect(result.error.message.en).toContain('3,900 characters');
  });

  it('the limit counts code points, not UTF-16 units or bytes', () => {
    // 3,900 Japanese characters are 11,700 UTF-8 bytes but still fit.
    const text = `"${'あ'.repeat(FIELD_LIMITS.formulaMaxLength - 2)}"`;
    expect(checkFormulaSyntax(text).ok).toBe(true);
  });

  it('too deeply nested → FORMULA_TOO_COMPLEX (no stack overflow)', () => {
    expect(checkFormulaSyntax(`${'('.repeat(100)}1${')'.repeat(100)}`).ok).toBe(true);
    const deep = checkFormulaSyntax(`${'('.repeat(1500)}1${')'.repeat(1500)}`);
    expect(deep).toMatchObject({ ok: false, error: { code: 'FORMULA_TOO_COMPLEX' } });
    expect(checkFormulaSyntax(`${'ABS('.repeat(101)}1${')'.repeat(101)}`)).toMatchObject({
      ok: false,
      error: { code: 'FORMULA_TOO_COMPLEX' },
    });
    // Long flat chains are fine.
    expect(checkFormulaSyntax(Array(1900).fill('1').join('+')).ok).toBe(true);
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

describe('parser precedence', () => {
  /** Fully parenthesized form of the AST. */
  const shape = (formula: string): string => {
    const result = parseFormula(formula);
    if (!result.ok) throw new Error(result.error.message.en);
    const show = (n: typeof result.ast): string => {
      switch (n.kind) {
        case 'binary':
          return `(${show(n.left)} ${n.operator} ${show(n.right)})`;
        case 'unary':
          return `(-${show(n.operand)})`;
        case 'call':
          return `${n.name}(${n.args.map(show).join(', ')})`;
        case 'field':
          return n.name;
        case 'string':
          return JSON.stringify(n.value);
        case 'null':
          return 'NULL';
        default:
          return String(n.value);
      }
    };
    return show(result.ast);
  };

  it.each([
    ['1 + 2 * 3', '(1 + (2 * 3))'],
    ['1 - 2 - 3', '((1 - 2) - 3)'],
    ['8 / 4 / 2', '((8 / 4) / 2)'],
    ['-a__c * 2', '((-a__c) * 2)'],
    ['a__c & b__c = c__c', '((a__c & b__c) = c__c)'],
    ['a__c < 1 = TRUE', '((a__c < 1) = true)'],
    ['a__c = 1 && b__c = 2 || c__c', '(((a__c = 1) && (b__c = 2)) || c__c)'],
    ['a__c || b__c && c__c', '(a__c || (b__c && c__c))'],
    ['(1 + 2) * 3', '((1 + 2) * 3)'],
    ['a__c == 1', '(a__c = 1)'],
    ['a__c != 1', '(a__c <> 1)'],
    ["'a\\nb'", '"a\\nb"'],
    ['if(x__c, null, 2)', 'IF(x__c, NULL, 2)'],
  ])('%s → %s', (formula, expected) => {
    expect(shape(formula)).toBe(expected);
  });
});
