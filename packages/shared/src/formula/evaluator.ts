import type { BinaryExpression, FormulaNode, FunctionCall } from './ast';
import { fail, type FormulaError, FormulaFailure } from './errors';
import { FieldPathResolver, fieldKey } from './field-paths';
import { type CheckedFormula, type CheckFormulaResult, checkFormula } from './type-checker';
import { codePointLength } from './tokenizer';
import {
  type BlankHandling,
  type FormulaFieldMeta,
  formulaDecimalPlaces,
  type FormulaReturnType,
  type FormulaSchema,
  type FormulaType,
  formulaTypeOfField,
} from './types';
import {
  dateParts,
  DEFAULT_FORMULA_TIME_ZONE,
  formatDate,
  formatDateTime,
  formatDateTimeIn,
  formatNumber,
  formatTime,
  isDateInRange,
  MS_PER_DAY,
  parseDate,
  parseDateTime,
  parseTime,
  roundHalfUp,
  tidyNumber,
  todayIn,
} from './values';

/**
 * Formula evaluator: checked AST + record data → value. Never uses eval.
 *
 * - IF, AND, OR and BLANKVALUE are lazy: `IF(Qty__c = 0, 0, Amount__c / Qty__c)`
 *   does not divide when Qty__c is 0.
 * - Blank handling: with 'zero', a blank number / currency / percent field is
 *   read as 0 (ISBLANK of it is then FALSE, as in Salesforce); with 'blank',
 *   arithmetic on a blank value gives blank.
 * - Percent fields are stored as shown (10 = 10%) and read as 0.1 inside
 *   formulas; a percent formula returns the shown number again (Salesforce).
 * - Numeric results are rounded half-up to the field's decimal places.
 * - TODAY() and TEXT(date/time) use the time zone (default Asia/Tokyo).
 * - Runtime errors (division by zero, VALUE("abc"), date out of range) give an
 *   error result; the record shows "#Error!" for that field.
 * - Cross-object references (`Account__r.Name`) read the parent records the
 *   caller gives through `parentRecord`; a missing parent (blank lookup,
 *   deleted record) makes every field of it blank.
 */

export interface EvaluateFormulaOptions {
  /** Fields of the object (formula fields with their formula settings). */
  fields: readonly FormulaFieldMeta[];
  returnType: FormulaReturnType;
  blankHandling?: BlankHandling;
  /** Decimal places of a numeric result (default: 0 for currency, else 2). */
  decimalPlaces?: number | null;
  /** The current time (default: now). */
  now?: Date;
  /** Time zone of TODAY() and TEXT(date/time) (default Asia/Tokyo). */
  timeZone?: string;
  /** API name of the object (needed for cross-object references). */
  objectApiName?: string;
  /** Fields of the related objects, for references like `Account__r.Name`. */
  schema?: FormulaSchema;
  /** Shared between evaluations of one request (keeps resolved metadata). */
  resolver?: FieldPathResolver;
  /**
   * The record reached from the evaluated record through the lookup /
   * master-detail fields `path` (API names, in order), as records.data with
   * the record name as `Name`; null when blank, deleted or not loaded.
   */
  parentRecord?: (path: readonly string[]) => Readonly<Record<string, unknown>> | null;
  /** Checked formulas of other formula fields (key: fieldKey()), shared between evaluations. */
  checkedCache?: Map<string, CheckFormulaResult>;
}

/** Result value as stored: number, text, boolean, 'YYYY-MM-DD', ISO date/time, 'HH:mm:ss.SSS'. */
export type FormulaValue = number | string | boolean | null;

export type EvaluateFormulaResult =
  { ok: true; value: FormulaValue } | { ok: false; error: FormulaError };

type Value = number | string | boolean | null;

interface Context {
  resolver: FieldPathResolver;
  /** The evaluated record (keys in lower case). */
  base: ReadonlyMap<string, unknown>;
  nowMs: number;
  timeZone: string;
  parentRecord: EvaluateFormulaOptions['parentRecord'];
  /** Records by lookup path (lower case, '.'-joined); null when missing. */
  records: Map<string, ReadonlyMap<string, unknown> | null>;
  checkedCache: Map<string, CheckFormulaResult>;
  /** Values of formula fields computed during this evaluation (key: path + field). */
  formulaValues: Map<string, Value>;
  inProgress: Set<string>;
}

/** The record a part of the formula reads: the evaluated one (path []) or a parent. */
interface Scope {
  object: string;
  /** Lookup field API names from the evaluated record. */
  path: readonly string[];
  record: ReadonlyMap<string, unknown>;
}

const lowerKeys = (data: Readonly<Record<string, unknown>>) =>
  new Map(Object.entries(data).map(([k, v]) => [k.toLowerCase(), v]));

const isBlank = (v: Value) => v === null || v === '';
const truthy = (v: Value) => v === true;

class Evaluator {
  constructor(
    private readonly ctx: Context,
    private readonly types: ReadonlyMap<FormulaNode, FormulaType>,
    private readonly blankHandling: BlankHandling,
    private readonly scope: Scope,
  ) {}

  private typeOf(node: FormulaNode): FormulaType {
    return this.types.get(node) ?? 'null';
  }

  evaluate(node: FormulaNode): Value {
    switch (node.kind) {
      case 'number':
      case 'string':
      case 'boolean':
        return node.value;
      case 'null':
        return null;
      case 'field':
        return this.field(node.name);
      case 'unary': {
        const v = this.evaluate(node.operand) as number | null;
        return v === null ? null : tidyNumber(-v) || 0;
      }
      case 'binary':
        return this.binary(node);
      case 'call':
        return this.call(node);
    }
  }

  private field(name: string): Value {
    const resolved = this.ctx.resolver.resolve(this.scope.object, name);
    // Checked before evaluation; never fails here.
    if ('error' in resolved) return null;
    const { field, relationships } = resolved;
    const type = formulaTypeOfField(field) ?? 'null';
    let scope: Scope | null = this.scope;
    if (relationships.length > 0) {
      const path = [...this.scope.path, ...relationships.map((r) => r.apiName)];
      const record = recordAt(this.ctx, path);
      scope = record ? { object: resolved.objectApiName, path, record } : null;
    }
    let value: Value;
    if (scope === null) value = type === 'boolean' ? false : null;
    else if (field.type === 'formula') value = formulaFieldValue(this.ctx, scope, field);
    else {
      const raw = scope.record.get(field.apiName.toLowerCase());
      value = readValue(raw, type, field.type === 'percent');
    }
    if (value === null && type === 'number' && this.blankHandling === 'zero') return 0;
    return value;
  }

  private binary(node: BinaryExpression): Value {
    if (node.operator === '&&') {
      return truthy(this.evaluate(node.left)) && truthy(this.evaluate(node.right));
    }
    if (node.operator === '||') {
      return truthy(this.evaluate(node.left)) || truthy(this.evaluate(node.right));
    }
    const lt = this.typeOf(node.left);
    const rt = this.typeOf(node.right);
    const l = this.evaluate(node.left);
    const r = this.evaluate(node.right);

    switch (node.operator) {
      case '&':
        return String(l ?? '') + String(r ?? '');
      case '=':
        return equals(l, r);
      case '<>':
        return !equals(l, r);
      case '<':
      case '>':
      case '<=':
      case '>=':
        return compare(node.operator, l, r);
      default:
        break;
    }

    if (node.operator === '+' && (lt === 'text' || rt === 'text')) {
      return String(l ?? '') + String(r ?? '');
    }
    if (l === null || r === null) return null;
    const a = l as number;
    const b = r as number;
    switch (node.operator) {
      case '+':
        if (lt === 'date' || rt === 'date') {
          return this.date(lt === 'date' ? a + Math.trunc(b) : b + Math.trunc(a), node);
        }
        if (lt === 'datetime') return Math.round(a + b * MS_PER_DAY);
        if (rt === 'datetime') return Math.round(b + a * MS_PER_DAY);
        return tidyNumber(a + b);
      case '-':
        if (lt === 'date' && rt === 'number') return this.date(a - Math.trunc(b), node);
        if (lt === 'datetime' && rt === 'number') return Math.round(a - b * MS_PER_DAY);
        if (lt === 'datetime' && rt === 'datetime') return tidyNumber((a - b) / MS_PER_DAY);
        return tidyNumber(a - b);
      case '*':
        return tidyNumber(a * b);
      case '/':
        if (b === 0) fail('FORMULA_DIVIDE_BY_ZERO', node.operatorStart, 1);
        return tidyNumber(a / b);
    }
    return null;
  }

  private date(days: number, node: FormulaNode): number {
    if (!isDateInRange(days)) fail('FORMULA_DATE_OUT_OF_RANGE', node.start, node.end - node.start);
    return days;
  }

  private call(node: FunctionCall): Value {
    const args = node.args;
    const arg = (i: number) => this.evaluate(args[i]!);
    const num = (i: number) => arg(i) as number | null;
    const text = (i: number) => (arg(i) as string | null) ?? '';

    switch (node.name) {
      // Lazy
      case 'IF':
        return truthy(arg(0)) ? arg(1) : arg(2);
      case 'AND':
        return args.every((a) => truthy(this.evaluate(a)));
      case 'OR':
        return args.some((a) => truthy(this.evaluate(a)));
      case 'BLANKVALUE': {
        const v = arg(0);
        return isBlank(v) ? arg(1) : v;
      }
      // Logic / blanks
      case 'NOT':
        return !truthy(arg(0));
      case 'ISBLANK':
        return isBlank(arg(0));
      case 'ISPICKVAL':
        return ((arg(0) as string | null) ?? '') === text(1);
      // Math
      case 'ROUND': {
        const [x, d] = [num(0), num(1)];
        return x === null || d === null ? null : roundHalfUp(x, d);
      }
      case 'ABS':
        return mapNumber(num(0), Math.abs);
      case 'FLOOR':
        return mapNumber(num(0), Math.floor);
      case 'CEILING':
        return mapNumber(num(0), Math.ceil);
      case 'MAX':
      case 'MIN': {
        const values = args.map((a) => this.evaluate(a) as number | null);
        if (values.some((v) => v === null)) return null;
        return (node.name === 'MAX' ? Math.max : Math.min)(...(values as number[]));
      }
      case 'MOD': {
        const [a, b] = [num(0), num(1)];
        if (a === null || b === null) return null;
        if (b === 0) fail('FORMULA_DIVIDE_BY_ZERO', args[1]!.start, args[1]!.end - args[1]!.start);
        return tidyNumber(a % b) || 0;
      }
      // Date / time
      case 'TODAY':
        return todayIn(this.ctx.nowMs, this.ctx.timeZone);
      case 'NOW':
        return this.ctx.nowMs;
      case 'YEAR':
      case 'MONTH':
      case 'DAY': {
        const days = num(0);
        if (days === null) return null;
        const parts = dateParts(days);
        return node.name === 'YEAR' ? parts.year : node.name === 'MONTH' ? parts.month : parts.day;
      }
      // Text
      case 'TEXT':
        return this.text(arg(0), this.typeOf(args[0]!));
      case 'VALUE':
        return parseNumberText(arg(0) as string | null, args[0]!);
      case 'LEN':
        return codePointLength(text(0));
      case 'UPPER':
        return text(0).toUpperCase();
      case 'LOWER':
        return text(0).toLowerCase();
      case 'LEFT':
      case 'RIGHT': {
        const chars = Array.from(text(0));
        const n = Math.trunc(num(1) ?? 0);
        if (n <= 0) return '';
        return (node.name === 'LEFT' ? chars.slice(0, n) : chars.slice(-n)).join('');
      }
      case 'CONTAINS':
        return text(0).includes(text(1));
    }
    return null;
  }

  private text(value: Value, type: FormulaType): Value {
    if (value === null) return null;
    switch (type) {
      case 'number':
        return formatNumber(value as number);
      case 'date':
        return formatDate(value as number);
      case 'datetime':
        return formatDateTimeIn(value as number, this.ctx.timeZone);
      case 'time':
        return formatTime(value as number);
      default:
        return String(value);
    }
  }
}

function mapNumber(v: number | null, fn: (x: number) => number): number | null {
  return v === null ? null : fn(tidyNumber(v)) || 0;
}

function equals(l: Value, r: Value): boolean {
  if (isBlank(l) || isBlank(r)) return isBlank(l) && isBlank(r);
  return l === r;
}

function compare(operator: '<' | '>' | '<=' | '>=', l: Value, r: Value): boolean {
  if (l === null || r === null) return false;
  // Both sides have the same type (checked): numbers, texts or date/time numbers.
  const a = l as number;
  const b = r as number;
  switch (operator) {
    case '<':
      return a < b;
    case '>':
      return a > b;
    case '<=':
      return a <= b;
    case '>=':
      return a >= b;
  }
}

const NUMBER_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function parseNumberText(value: string | null, node: FormulaNode): number | null {
  if (value === null || value.trim() === '') return null;
  const trimmed = value.trim();
  if (!NUMBER_TEXT.test(trimmed)) {
    fail('FORMULA_INVALID_NUMBER_TEXT', node.start, node.end - node.start, { value });
  }
  return Number(trimmed);
}

/** A stored field value (records.data) → the engine's value of the formula type. */
function readValue(raw: unknown, type: FormulaType, isPercent: boolean): Value {
  if (raw === null || raw === undefined) return type === 'boolean' ? false : null;
  switch (type) {
    case 'number': {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
      if (!Number.isFinite(n) || (typeof raw === 'string' && raw.trim() === '')) return null;
      return isPercent ? tidyNumber(n / 100) : n;
    }
    case 'boolean':
      return raw === true;
    case 'date':
      return typeof raw === 'string' ? parseDate(raw) : null;
    case 'datetime':
      return parseDateTime(raw);
    case 'time':
      return typeof raw === 'string' ? parseTime(raw) : null;
    case 'text':
    case 'picklist':
      return typeof raw === 'string' ? raw : typeof raw === 'number' ? String(raw) : null;
    default:
      return null;
  }
}

/**
 * The record at a lookup path (parents are read once per evaluation), or
 * null when a lookup on the way is blank or its record is missing.
 */
function recordAt(ctx: Context, path: readonly string[]): ReadonlyMap<string, unknown> | null {
  if (path.length === 0) return ctx.base;
  const key = path.join('.').toLowerCase();
  if (!ctx.records.has(key)) {
    const from = recordAt(ctx, path.slice(0, -1));
    const id = from?.get(path.at(-1)!.toLowerCase());
    const data = typeof id === 'string' && id !== '' ? (ctx.parentRecord?.(path) ?? null) : null;
    ctx.records.set(key, data ? lowerKeys(data) : null);
  }
  return ctx.records.get(key)!;
}

/** The checked formula of a formula field (checked once per cache). */
function checkedFormulaOf(
  ctx: Context,
  object: string,
  field: FormulaFieldMeta,
): CheckFormulaResult {
  const key = fieldKey(object, field.apiName);
  let checked = ctx.checkedCache.get(key);
  if (!checked) {
    checked = checkFormula(field.formula ?? '', {
      fields: [...(ctx.resolver.fieldsOf(object)?.values() ?? [])],
      objectApiName: object,
      resolver: ctx.resolver,
      returnType: field.returnType,
    });
    ctx.checkedCache.set(key, checked);
  }
  return checked;
}

/** Value of another formula field (computed once per record and evaluation, rounded like its stored value). */
function formulaFieldValue(ctx: Context, scope: Scope, field: FormulaFieldMeta): Value {
  const key = `${scope.path.join('.')}|${field.apiName}`.toLowerCase();
  if (ctx.formulaValues.has(key)) return ctx.formulaValues.get(key)!;
  // Cycles are refused when formulas are saved; never loop on old data.
  if (ctx.inProgress.has(key) || !field.returnType) return null;
  ctx.inProgress.add(key);
  try {
    const checked = checkedFormulaOf(ctx, scope.object, field);
    if (!checked.ok) return null;
    let value = new Evaluator(ctx, checked.types, field.blankHandling ?? 'zero', scope).evaluate(
      checked.ast,
    );
    if (typeof value === 'number' && checked.resultType === 'number') {
      value = roundNumber(value, field.returnType, field.decimalPlaces) ?? null;
      if (value !== null && field.returnType === 'percent') value = tidyNumber(value / 100);
    }
    ctx.formulaValues.set(key, value);
    return value;
  } finally {
    ctx.inProgress.delete(key);
  }
}

/** Rounds a numeric result to the field's decimal places (percent: in its shown form). */
function roundNumber(
  value: number,
  returnType: FormulaReturnType,
  decimalPlaces: number | null | undefined,
): number | null {
  const shown = returnType === 'percent' ? value * 100 : value;
  const rounded = roundHalfUp(shown, formulaDecimalPlaces(returnType, decimalPlaces));
  return Number.isFinite(rounded) ? rounded : null;
}

function output(
  value: Value,
  resultType: FormulaType,
  options: EvaluateFormulaOptions,
): FormulaValue {
  if (options.returnType === 'checkbox') return value === true;
  if (value === null || value === '') return null;
  switch (resultType) {
    case 'number':
      return roundNumber(value as number, options.returnType, options.decimalPlaces);
    case 'date':
      return formatDate(value as number);
    case 'datetime':
      return formatDateTime(value as number);
    case 'time':
      return formatTime(value as number);
    default:
      return value;
  }
}

/** Evaluates an already checked formula for one record (`record`: records.data, keyed by api_name). */
export function evaluateCheckedFormula(
  checked: CheckedFormula,
  record: Readonly<Record<string, unknown>>,
  options: EvaluateFormulaOptions,
): EvaluateFormulaResult {
  const object = options.objectApiName ?? options.resolver?.baseObject ?? '';
  const base = lowerKeys(record);
  const ctx: Context = {
    base,
    resolver: options.resolver ?? new FieldPathResolver(object, options.fields, options.schema),
    nowMs: (options.now ?? new Date()).getTime(),
    timeZone: options.timeZone ?? DEFAULT_FORMULA_TIME_ZONE,
    parentRecord: options.parentRecord,
    records: new Map(),
    checkedCache: options.checkedCache ?? new Map(),
    formulaValues: new Map(),
    inProgress: new Set(),
  };
  const scope: Scope = { object, path: [], record: base };
  try {
    const value = new Evaluator(
      ctx,
      checked.types,
      options.blankHandling ?? 'zero',
      scope,
    ).evaluate(checked.ast);
    return { ok: true, value: output(value, checked.resultType, options) };
  } catch (error) {
    if (error instanceof FormulaFailure) return { ok: false, error: error.error };
    throw error;
  }
}

/** Checks and evaluates a formula for one record. */
export function evaluateFormula(
  formula: string,
  record: Readonly<Record<string, unknown>>,
  options: EvaluateFormulaOptions,
): EvaluateFormulaResult {
  const checked = checkFormula(formula, {
    fields: options.fields,
    objectApiName: options.objectApiName,
    schema: options.schema,
    resolver: options.resolver,
    returnType: options.returnType,
  });
  if (!checked.ok) return checked;
  return evaluateCheckedFormula(checked, record, options);
}
