/**
 * Syntax-only check of a formula (no field metadata needed), kept with the
 * function names the field API used since Milestone 3-C. The full check with
 * field types and return type is `checkFormula()` (type-checker.ts).
 */
import type { FormulaError } from './errors';
import { FORMULA_FUNCTION_NAMES } from './function-names';
import { parseFormula } from './parser';

export const FORMULA_FUNCTIONS = FORMULA_FUNCTION_NAMES;

export type FormulaCheckResult =
  { ok: true; references: string[] } | { ok: false; error: FormulaError };

/**
 * Checks the syntax of a formula and returns its field references (API names
 * as written, without duplicates ignoring case, in order of appearance), or
 * the first error.
 */
export function checkFormulaSyntax(formula: string): FormulaCheckResult {
  const result = parseFormula(formula);
  return result.ok ? { ok: true, references: result.references } : result;
}

/** Field API names a formula refers to (empty when the formula is invalid). */
export function extractFieldReferences(formula: string): string[] {
  const result = parseFormula(formula);
  return result.ok ? result.references : [];
}
