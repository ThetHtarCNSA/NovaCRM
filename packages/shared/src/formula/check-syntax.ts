/**
 * Formula "Check Syntax" — STUB (Milestone 3-C).
 *
 * A small scanner that catches the most common mistakes and lists the field
 * references of a formula. It does not build an AST or check operator order:
 * Milestone 3-D replaces it with the real tokenizer → parser → evaluator in
 * this folder (keeping the same exported functions). Never uses eval.
 *
 * Checks: not blank; string literals closed; parentheses balanced; only known
 * characters/operators; functions are known (CLAUDE.md §6.2).
 */

export const FORMULA_FUNCTIONS = [
  'IF',
  'AND',
  'OR',
  'NOT',
  'ROUND',
  'ABS',
  'MAX',
  'MIN',
  'MOD',
  'FLOOR',
  'CEILING',
  'TODAY',
  'NOW',
  'TEXT',
  'VALUE',
  'LEN',
  'UPPER',
  'LOWER',
  'LEFT',
  'RIGHT',
  'CONTAINS',
  'ISBLANK',
  'BLANKVALUE',
  'ISPICKVAL',
  'YEAR',
  'MONTH',
  'DAY',
] as const;

const FUNCTIONS: ReadonlySet<string> = new Set(FORMULA_FUNCTIONS);
const LITERALS: ReadonlySet<string> = new Set(['TRUE', 'FALSE', 'NULL']);
const OPERATORS = [
  '&&',
  '||',
  '<>',
  '<=',
  '>=',
  '!=',
  '==',
  '+',
  '-',
  '*',
  '/',
  '&',
  '=',
  '<',
  '>',
];

export interface FormulaSyntaxError {
  /** 0-based character position of the problem in the formula text. */
  position: number;
  message: string;
}

export type FormulaCheckResult =
  { ok: true; references: string[] } | { ok: false; error: FormulaSyntaxError };

/**
 * Checks a formula and returns its field references (API names as written,
 * without duplicates, in order of appearance), or the first error found.
 */
export function checkFormulaSyntax(formula: string): FormulaCheckResult {
  const fail = (position: number, message: string): FormulaCheckResult => ({
    ok: false,
    error: { position, message },
  });
  if (formula.trim() === '') return fail(0, 'formula is empty');

  const references: string[] = [];
  const seen = new Set<string>();
  const openParens: number[] = [];
  let i = 0;

  while (i < formula.length) {
    const ch = formula[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    // String literal: "..." or '...' with backslash escapes.
    if (ch === '"' || ch === "'") {
      const start = i;
      i += 1;
      while (i < formula.length && formula[i] !== ch) i += formula[i] === '\\' ? 2 : 1;
      if (i >= formula.length) return fail(start, 'string literal is not closed');
      i += 1;
      continue;
    }
    // Number: 12, 3.5, .5
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(formula[i + 1] ?? ''))) {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(formula.slice(i))!;
      i += match[0].length;
      continue;
    }
    // Identifier: function name, literal or field reference.
    if (/[A-Za-z_]/.test(ch)) {
      const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(formula.slice(i))![0];
      const start = i;
      i += name.length;
      let next = i;
      while (next < formula.length && /\s/.test(formula[next]!)) next += 1;
      if (formula[next] === '(') {
        if (!FUNCTIONS.has(name.toUpperCase())) return fail(start, `unknown function ${name}`);
      } else if (!LITERALS.has(name.toUpperCase())) {
        const key = name.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          references.push(name);
        }
      }
      continue;
    }
    if (ch === '(') {
      openParens.push(i);
      i += 1;
      continue;
    }
    if (ch === ')') {
      if (openParens.pop() === undefined) return fail(i, 'unexpected )');
      i += 1;
      continue;
    }
    if (ch === ',') {
      i += 1;
      continue;
    }
    const op = OPERATORS.find((o) => formula.startsWith(o, i));
    if (op) {
      i += op.length;
      continue;
    }
    return fail(i, `unexpected character ${ch}`);
  }

  const unclosed = openParens.pop();
  if (unclosed !== undefined) return fail(unclosed, '( is not closed');
  return { ok: true, references };
}

/** Field API names a formula refers to (empty when the formula is invalid). */
export function extractFieldReferences(formula: string): string[] {
  const result = checkFormulaSyntax(formula);
  return result.ok ? result.references : [];
}
