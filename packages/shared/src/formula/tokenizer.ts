import { FIELD_LIMITS } from '../field-types';
import { fail } from './errors';

/**
 * Formula tokenizer: text → tokens.
 *
 * The text is split into Unicode code points first, so every `start` / `end`
 * is a code-point index (a Japanese character or an emoji counts as one).
 *
 * Tokens: numbers (`12`, `3.5`, `.5`), strings (`"…"` or `'…'` with `\"`,
 * `\'`, `\\`, `\n`, `\t`, `\r` escapes), identifiers (functions, fields,
 * field paths across relationships like `Account__r.Name`, TRUE / FALSE / NULL), operators and `( ) ,`. Full-width punctuation that a
 * Japanese IME produces (（ ） ＝ …) is reported with its half-width form.
 */

export type TokenKind = 'number' | 'string' | 'identifier' | 'operator' | '(' | ')' | ',' | 'eof';

export interface Token {
  kind: TokenKind;
  /** Source text of the token (for strings: the unescaped value). */
  text: string;
  /** For numbers: the value. */
  value?: number;
  start: number;
  end: number;
}

export const OPERATORS = [
  '&&',
  '||',
  '<>',
  '!=',
  '<=',
  '>=',
  '==',
  '+',
  '-',
  '*',
  '/',
  '&',
  '=',
  '<',
  '>',
] as const;
export type Operator = (typeof OPERATORS)[number];

/** Full-width characters (outside strings) and the half-width character to type instead. */
export const FULLWIDTH_CHARACTERS: Readonly<Record<string, string>> = {
  '（': '(',
  '）': ')',
  '＝': '=',
  '＋': '+',
  '－': '-',
  '＊': '*',
  '／': '/',
  '＆': '&',
  '“': '"',
  '”': '"',
  '‘': "'",
  '’': "'",
  '，': ',',
  '＜': '<',
  '＞': '>',
};

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r' };

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
const isIdentStart = (c: string | undefined) => c !== undefined && /^[A-Za-z_]$/.test(c);
const isIdentPart = (c: string | undefined) => c !== undefined && /^[A-Za-z0-9_]$/.test(c);
const isSpace = (c: string) => /^\s$/u.test(c);

/** Number of code points of a string (what positions count). */
export function codePointLength(text: string): number {
  return Array.from(text).length;
}

export function tokenize(formula: string): Token[] {
  const chars = Array.from(formula);
  if (chars.length > FIELD_LIMITS.formulaMaxLength) {
    fail('FORMULA_TOO_COMPLEX', FIELD_LIMITS.formulaMaxLength, 0, TOO_COMPLEX_PARAMS);
  }
  if (chars.every(isSpace)) fail('FORMULA_EMPTY', 0, 0);

  const tokens: Token[] = [];
  let i = 0;
  while (i < chars.length) {
    const c = chars[i]!;
    if (isSpace(c)) {
      i += 1;
      continue;
    }
    const start = i;

    if (c === '"' || c === "'") {
      let value = '';
      i += 1;
      while (i < chars.length && chars[i] !== c) {
        if (chars[i] === '\\' && i + 1 < chars.length) {
          const next = chars[i + 1]!;
          value += ESCAPES[next] ?? next;
          i += 2;
        } else {
          value += chars[i];
          i += 1;
        }
      }
      if (i >= chars.length) fail('FORMULA_UNCLOSED_STRING', start, 1, { quote: c });
      i += 1;
      tokens.push({ kind: 'string', text: value, start, end: i });
      continue;
    }

    if (isDigit(c) || (c === '.' && isDigit(chars[i + 1]))) {
      while (isDigit(chars[i])) i += 1;
      if (chars[i] === '.') {
        i += 1;
        while (isDigit(chars[i])) i += 1;
      }
      const text = chars.slice(start, i).join('');
      tokens.push({ kind: 'number', text, value: Number(text), start, end: i });
      continue;
    }

    if (isIdentStart(c)) {
      // A field path across relationships is one identifier: Account__r.Owner__r.Name
      for (;;) {
        while (isIdentPart(chars[i])) i += 1;
        if (chars[i] !== '.' || !isIdentStart(chars[i + 1])) break;
        i += 1;
      }
      tokens.push({ kind: 'identifier', text: chars.slice(start, i).join(''), start, end: i });
      continue;
    }

    if (c === '(' || c === ')' || c === ',') {
      i += 1;
      tokens.push({ kind: c, text: c, start, end: i });
      continue;
    }

    const op = OPERATORS.find((o) => chars.slice(i, i + o.length).join('') === o);
    if (op) {
      i += op.length;
      tokens.push({ kind: 'operator', text: op, start, end: i });
      continue;
    }

    const halfWidth = FULLWIDTH_CHARACTERS[c];
    if (halfWidth !== undefined) {
      fail('FORMULA_FULLWIDTH_CHARACTER', start, 1, { found: c, expected: halfWidth });
    }
    fail('FORMULA_UNEXPECTED_CHARACTER', start, 1, { found: c });
  }
  tokens.push({ kind: 'eof', text: '', start: chars.length, end: chars.length });
  return tokens;
}

/** Nesting levels the parser accepts (keeps recursion far from the stack limit). */
export const FORMULA_MAX_DEPTH = 100;

export const TOO_COMPLEX_PARAMS = {
  max: FIELD_LIMITS.formulaMaxLength.toLocaleString('en-US'),
  depth: FORMULA_MAX_DEPTH,
};
