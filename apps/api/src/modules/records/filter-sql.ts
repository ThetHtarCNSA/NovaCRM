import {
  type FilterLogicNode,
  type FilterOperator,
  filterValueKind,
  normalizeSearchText,
  resolveDateRange,
  tenantTimeZone,
} from '@novacrm/shared';
import { type RawBuilder, sql } from 'kysely';
import type { RecordField } from './record-fields';
import { containsPattern, textExpr } from './record-query';

/*
 * Checked filter conditions (packages/shared/src/filters.ts) as SQL over
 * `records as r`. Values are always bound parameters. Every condition is true
 * or false, never null: "not equal" and "does not contain" include blank
 * values, the other comparisons do not (Salesforce).
 *
 * Texts are compared as normalizeSearchText(), like every search: カナ / かな,
 * full / half width and upper / lower case are the same.
 */

export interface CheckedCondition {
  field: RecordField;
  operator: FilterOperator;
  /** From checkFilterCondition(). */
  values: string[];
}

type Comparison = 'eq' | 'lt' | 'gt' | 'lte' | 'gte';

const POSITIVE: Partial<Record<FilterOperator, FilterOperator>> = {
  neq: 'eq',
  not_contains: 'contains',
  not_blank: 'blank',
};

const SQL_OPERATOR = { eq: sql`=`, lt: sql`<`, gt: sql`>`, lte: sql`<=`, gte: sql`>=` };

export function conditionSql({ field, operator, values }: CheckedCondition): RawBuilder<boolean> {
  const positive = POSITIVE[operator];
  const matches = sql<boolean>`coalesce(${positiveSql(field, positive ?? operator, values)}, false)`;
  return positive ? sql<boolean>`(not ${matches})` : matches;
}

function positiveSql(
  field: RecordField,
  operator: FilterOperator,
  values: string[],
): RawBuilder<boolean> {
  const text = textExpr(field);
  if (operator === 'blank') return sql<boolean>`(coalesce(${text}, '') = '')`;
  const value = values[0]!;
  const comparison = operator as Comparison;
  switch (filterValueKind(field.type)) {
    case 'number':
      return sql<boolean>`((${text})::numeric ${SQL_OPERATOR[comparison]} ${value}::numeric)`;
    case 'time':
      return sql<boolean>`((${text})::time ${SQL_OPERATOR[comparison]} ${value}::time)`;
    case 'date': {
      const { from, to } = resolveDateRange(value)!;
      return rangeSql(sql`(${text})::date`, comparison, sql`${from}::date`, sql`(${to}::date + 1)`);
    }
    case 'datetime': {
      // The days in the tenant's time zone.
      const { from, to } = resolveDateRange(value)!;
      const zone = tenantTimeZone();
      return rangeSql(
        field.systemColumn ? sql.ref(`r.${field.systemColumn}`) : sql`(${text})::timestamptz`,
        comparison,
        sql`(${from}::date::timestamp at time zone ${zone})`,
        sql`((${to}::date + 1)::timestamp at time zone ${zone})`,
      );
    }
    case 'checkbox':
      return sql<boolean>`(coalesce((${text})::boolean, false) = ${value === 'true'})`;
    case 'picklist':
      return sql<boolean>`(${text} = any(${values}::text[]))`;
    case 'multi_picklist':
      return sql<boolean>`((r.data -> ${field.apiName}) ?| ${values}::text[])`;
    default:
      return referenceOrText(field, text, (expr) => textSql(expr, operator, value));
  }
}

/** Compares with the days from `start` until before `end`. */
function rangeSql(
  expr: RawBuilder<unknown>,
  operator: Comparison,
  start: RawBuilder<unknown>,
  end: RawBuilder<unknown>,
): RawBuilder<boolean> {
  switch (operator) {
    case 'eq':
      return sql<boolean>`(${expr} >= ${start} and ${expr} < ${end})`;
    case 'lt':
      return sql<boolean>`(${expr} < ${start})`;
    case 'gte':
      return sql<boolean>`(${expr} >= ${start})`;
    case 'lte':
      return sql<boolean>`(${expr} < ${end})`;
    case 'gt':
      return sql<boolean>`(${expr} >= ${end})`;
  }
}

function textSql(
  expr: RawBuilder<unknown>,
  operator: FilterOperator,
  value: string,
): RawBuilder<boolean> {
  const normalized = normalizeSearchText(value);
  const stored = sql`search_normalize(${expr})`;
  if (operator === 'contains') return sql<boolean>`(${stored} like ${containsPattern(normalized)})`;
  if (operator === 'starts_with') {
    return sql<boolean>`(${stored} like ${containsPattern(normalized).slice(1)})`;
  }
  return sql<boolean>`(${stored} = ${normalized})`;
}

/** Lookups compare the related record's name, or the user's name (in either order). */
function referenceOrText(
  field: RecordField,
  text: RawBuilder<string | null>,
  compare: (expr: RawBuilder<unknown>) => RawBuilder<boolean>,
): RawBuilder<boolean> {
  if (field.systemColumn) {
    const last = compare(sql`concat_ws(' ', u.last_name, u.first_name)`);
    const first = compare(sql`concat_ws(' ', u.first_name, u.last_name)`);
    return sql<boolean>`exists (
      select 1 from users u
      where u.id = ${sql.ref(`r.${field.systemColumn}`)} and (${last} or ${first})
    )`;
  }
  if (field.relatedObjectId) {
    return sql<boolean>`exists (
      select 1 from records rr
      where rr.id = (${text})::uuid and not rr.is_deleted and ${compare(sql`rr.name`)}
    )`;
  }
  return compare(text);
}

/** The whole filter; null when it has no conditions. */
export function filterSql(
  node: FilterLogicNode,
  conditions: readonly CheckedCondition[],
): RawBuilder<boolean> | null {
  if (node.type === 'condition') return conditionSql(conditions[node.index]!);
  const parts = node.children.flatMap((child) => filterSql(child, conditions) ?? []);
  if (parts.length === 0) return null;
  return sql<boolean>`(${sql.join(parts, node.type === 'and' ? sql` and ` : sql` or `)})`;
}
