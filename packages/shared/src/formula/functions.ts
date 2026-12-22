import type { FormulaFunctionName } from './function-names';
import type { FormulaType } from './types';

/**
 * Signatures of the formula functions, used by the type checker.
 * The implementations are in evaluator.ts (IF, AND, OR and BLANKVALUE are
 * evaluated lazily there).
 *
 * `args(i)` lists the types argument i accepts; 'same' means "the same type as
 * the previous value argument" (IF branches, BLANKVALUE). The NULL literal is
 * accepted wherever a value is.
 */
export interface FunctionSignature {
  minArgs: number;
  maxArgs: number;
  args: (index: number) => readonly FormulaType[] | 'same';
  /** Result type from the (checked) argument types. */
  returns: (argTypes: readonly FormulaType[]) => FormulaType;
  /** Argument indexes where a picklist field may be used directly. */
  picklistArgs?: readonly number[];
}

const VALUE_TYPES: readonly FormulaType[] = [
  'number',
  'text',
  'boolean',
  'date',
  'datetime',
  'time',
];
const ANY_TYPES: readonly FormulaType[] = [...VALUE_TYPES, 'picklist'];

const fixed = (
  types: readonly (readonly FormulaType[])[],
  result: FormulaType,
  picklistArgs?: readonly number[],
): FunctionSignature => ({
  minArgs: types.length,
  maxArgs: types.length,
  args: (i) => types[i]!,
  returns: () => result,
  picklistArgs,
});

const variadic = (type: FormulaType, result: FormulaType): FunctionSignature => ({
  minArgs: 1,
  maxArgs: Number.POSITIVE_INFINITY,
  args: () => [type],
  returns: () => result,
});

/** The first non-NULL type among the value arguments (NULL when all are NULL). */
const firstValueType = (types: readonly FormulaType[]): FormulaType =>
  types.find((t) => t !== 'null') ?? 'null';

const N: readonly FormulaType[] = ['number'];
const T: readonly FormulaType[] = ['text'];
const B: readonly FormulaType[] = ['boolean'];
const D: readonly FormulaType[] = ['date'];

export const FUNCTION_SIGNATURES: Record<FormulaFunctionName, FunctionSignature> = {
  IF: {
    minArgs: 3,
    maxArgs: 3,
    args: (i) => (i === 0 ? B : i === 1 ? VALUE_TYPES : 'same'),
    returns: (types) => firstValueType(types.slice(1)),
  },
  AND: variadic('boolean', 'boolean'),
  OR: variadic('boolean', 'boolean'),
  NOT: fixed([B], 'boolean'),
  ROUND: fixed([N, N], 'number'),
  ABS: fixed([N], 'number'),
  MAX: variadic('number', 'number'),
  MIN: variadic('number', 'number'),
  MOD: fixed([N, N], 'number'),
  FLOOR: fixed([N], 'number'),
  CEILING: fixed([N], 'number'),
  TODAY: fixed([], 'date'),
  NOW: fixed([], 'datetime'),
  TEXT: fixed([['number', 'date', 'datetime', 'time', 'picklist']], 'text', [0]),
  VALUE: fixed([T], 'number'),
  LEN: fixed([T], 'number'),
  UPPER: fixed([T], 'text'),
  LOWER: fixed([T], 'text'),
  LEFT: fixed([T, N], 'text'),
  RIGHT: fixed([T, N], 'text'),
  CONTAINS: fixed([T, T], 'boolean'),
  ISBLANK: fixed([ANY_TYPES], 'boolean', [0]),
  BLANKVALUE: {
    minArgs: 2,
    maxArgs: 2,
    args: (i) => (i === 0 ? VALUE_TYPES : 'same'),
    returns: firstValueType,
  },
  ISPICKVAL: fixed([['picklist'], T], 'boolean', [0]),
  YEAR: fixed([D], 'number'),
  MONTH: fixed([D], 'number'),
  DAY: fixed([D], 'number'),
};
