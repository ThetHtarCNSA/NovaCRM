import { z } from 'zod';
import type { FieldTypeKey } from './field-types';
import { normalizeDate, normalizeDecimal, normalizeTime, type RecordFieldMeta } from './records';
import { normalizeSearchText } from './search';
import type { SystemColumn } from './system-fields';

/*
 * The filter engine shared by list views (milestone 6-E) and reports (6-F):
 * conditions "field operator values", joined by filter-logic.ts. This file says
 * which operators a field has and checks the values; the API turns checked
 * conditions into SQL (apps/api/src/modules/records/filter-sql.ts).
 *
 * Dates are compared as ranges of calendar days (DateRange): a relative date
 * (今月, 今日 …; 6-F) only has to resolve to such a range in resolveDateRange(),
 * and every place that filters can use it.
 */

export const FILTER_OPERATORS = [
  'eq',
  'neq',
  'lt',
  'gt',
  'lte',
  'gte',
  'contains',
  'not_contains',
  'starts_with',
  'blank',
  'not_blank',
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

export const FILTER_LIMITS = {
  maxConditions: 20,
  valueMaxLength: 255,
  /** Picklist values in one condition (any of them). */
  maxValues: 100,
} as const;

export const filterConditionSchema = z.strictObject({
  /** Field API name. */
  field: z.string().trim().min(1).max(100),
  operator: z.enum(FILTER_OPERATORS),
  /**
   * As typed: decimals "1234.5", dates "YYYY-MM-DD" (Date/Time fields too: the
   * whole day in the tenant's time zone), times "HH:mm", "true" / "false",
   * picklist API names (several = any of them), other types text. Empty for
   * blank / not_blank.
   */
  values: z
    .array(z.string().max(FILTER_LIMITS.valueMaxLength))
    .max(FILTER_LIMITS.maxValues)
    .default([]),
});
export type FilterCondition = z.output<typeof filterConditionSchema>;

/** How the values of a field are compared (and typed in the editor). */
export type FilterValueKind =
  'text' | 'number' | 'date' | 'datetime' | 'time' | 'checkbox' | 'picklist' | 'multi_picklist';

export type FilterField = Pick<RecordFieldMeta, 'apiName' | 'type' | 'picklistValues'> & {
  systemColumn?: SystemColumn | null;
};

const VALUE_KINDS: Partial<Record<FieldTypeKey, FilterValueKind>> = {
  auto_number: 'text',
  text: 'text',
  text_area: 'text',
  long_text_area: 'text',
  phone: 'text',
  email: 'text',
  url: 'text',
  // The related record's (or user's) name.
  lookup: 'text',
  master_detail: 'text',
  number: 'number',
  currency: 'number',
  percent: 'number',
  roll_up_summary: 'number',
  date: 'date',
  datetime: 'datetime',
  time: 'time',
  checkbox: 'checkbox',
  picklist: 'picklist',
  multi_picklist: 'multi_picklist',
};

/** Only "is blank" makes sense (formatted, encrypted or composite values). */
const BLANK_ONLY_TYPES: readonly FieldTypeKey[] = [
  'rich_text_area',
  'encrypted_text',
  'geolocation',
];

const BLANK_OPERATORS: readonly FilterOperator[] = ['blank', 'not_blank'];
const RANGE: readonly FilterOperator[] = [
  'eq',
  'neq',
  'lt',
  'gt',
  'lte',
  'gte',
  ...BLANK_OPERATORS,
];
const KIND_OPERATORS: Record<FilterValueKind, readonly FilterOperator[]> = {
  text: ['eq', 'neq', 'contains', 'not_contains', 'starts_with', ...BLANK_OPERATORS],
  number: RANGE,
  date: RANGE,
  datetime: RANGE,
  time: RANGE,
  checkbox: ['eq'],
  picklist: ['eq', 'neq', ...BLANK_OPERATORS],
  multi_picklist: ['contains', 'not_contains', ...BLANK_OPERATORS],
};

/** null when the field has no values to compare (see filterOperatorsOf()). */
export function filterValueKind(type: FieldTypeKey): FilterValueKind | null {
  return VALUE_KINDS[type] ?? null;
}

/** Operators of a field type; empty when it cannot be filtered (formula, external lookup). */
export function filterOperatorsOf(type: FieldTypeKey): readonly FilterOperator[] {
  if (BLANK_ONLY_TYPES.includes(type)) return BLANK_OPERATORS;
  const kind = filterValueKind(type);
  return kind ? KIND_OPERATORS[kind] : [];
}

export const needsFilterValue = (operator: FilterOperator) => !BLANK_OPERATORS.includes(operator);

/** Several values = any of them. Other kinds take exactly one. */
export const allowsManyFilterValues = (kind: FilterValueKind | null) =>
  kind === 'picklist' || kind === 'multi_picklist';

/** First and last calendar day (inclusive, "YYYY-MM-DD"). */
export interface DateRange {
  from: string;
  to: string;
}

/**
 * The days a date value stands for; null when it is not a date.
 * 6-F adds relative dates (今日, 今月 …) here, with today from tenantToday().
 */
export function resolveDateRange(value: string): DateRange | null {
  const day = normalizeDate(value);
  return day === null ? null : { from: day, to: day };
}

export type FilterIssueCode =
  | 'FIELD_NOT_FILTERABLE'
  | 'FIELD_REQUIRED'
  | 'FIELD_INVALID'
  | 'FIELD_INVALID_NUMBER'
  | 'FIELD_INVALID_DATE'
  | 'FIELD_INVALID_TIME'
  | 'FIELD_INVALID_PICKLIST';

export type FilterCheckResult =
  { ok: true; values: string[] } | { ok: false; code: FilterIssueCode };

/**
 * Checks the operator and values of a condition on `field` and returns the
 * values in their stored form (decimals, times, picklist API names; texts are
 * only trimmed). Inactive picklist values are fine: records may still have them.
 */
export function checkFilterCondition(
  field: FilterField,
  condition: Pick<FilterCondition, 'operator' | 'values'>,
): FilterCheckResult {
  const { operator } = condition;
  if (!filterOperatorsOf(field.type).includes(operator)) {
    return { ok: false, code: 'FIELD_NOT_FILTERABLE' };
  }
  if (!needsFilterValue(operator)) return { ok: true, values: [] };
  const kind = filterValueKind(field.type);
  const raw = condition.values.map((v) => v.trim()).filter((v) => v !== '');
  if (raw.length === 0) return { ok: false, code: 'FIELD_REQUIRED' };
  if (raw.length > 1 && !allowsManyFilterValues(kind)) return { ok: false, code: 'FIELD_INVALID' };

  const values: string[] = [];
  for (const text of raw) {
    const checked = checkValue(field, kind, text);
    if (!checked.ok) return checked;
    for (const value of checked.values) if (!values.includes(value)) values.push(value);
  }
  return { ok: true, values };
}

function checkValue(
  field: FilterField,
  kind: FilterValueKind | null,
  text: string,
): FilterCheckResult {
  const result = (value: string | null, code: FilterIssueCode): FilterCheckResult =>
    value === null ? { ok: false, code } : { ok: true, values: [value] };
  switch (kind) {
    case 'number':
      return result(normalizeDecimal(text), 'FIELD_INVALID_NUMBER');
    case 'date':
    case 'datetime':
      return result(resolveDateRange(text) ? text : null, 'FIELD_INVALID_DATE');
    case 'time':
      return result(normalizeTime(text), 'FIELD_INVALID_TIME');
    case 'checkbox':
      return result(text === 'true' || text === 'false' ? text : null, 'FIELD_INVALID');
    case 'picklist':
    case 'multi_picklist': {
      const found = field.picklistValues.find(
        (v) => v.apiName.toLowerCase() === text.toLowerCase(),
      );
      if (found) return { ok: true, values: [found.apiName] };
      return { ok: false, code: 'FIELD_INVALID_PICKLIST' };
    }
    default:
      // A text of characters that disappear when normalized would match everything.
      return result(normalizeSearchText(text).trim() === '' ? null : text, 'FIELD_REQUIRED');
  }
}
