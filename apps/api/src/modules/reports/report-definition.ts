import {
  canBeListColumn,
  checkFilterCondition,
  CHILD_COUNT_KEY,
  COUNT_MEASURE,
  type DateContext,
  filterLogicNode,
  type FilterCondition,
  type FilterField,
  isReportDateField,
  isReportGroupField,
  isReportSummaryField,
  parseReportFieldKey,
  type ReportDateUnit,
  type ReportDefinition,
  reportFieldKey,
  type ReportJoin,
  reportMeasureKey,
  type ReportSource,
  type ReportSummaryFunction,
  SORTABLE_FIELD_TYPES,
} from '@novacrm/shared';
import { type RawBuilder, sql } from 'kysely';
import { AppError, type FieldError } from '../../common/app-error';
import { type Comparison, conditionSql, filterSql, numberSql } from '../records/filter-sql';
import { canFilterBy } from '../records/list-view-store';
import type { RecordField } from '../records/record-fields';
import type { RecordAlias } from '../records/record-query';
import type { ObjectScope } from '../records/records.service';

/** The objects a report reads, as the caller may see them. */
export interface ReportScope {
  /** The rows: the only object, or the child. */
  main: ObjectScope;
  /** The main object's field to the parent, and the parent. */
  relationship: RecordField | null;
  parent: ObjectScope | null;
}

export interface ReportField {
  key: string;
  source: ReportSource;
  field: RecordField;
}

/** `records` in the report's FROM clause: r = main, p = parent. */
export const aliasOf = ({ source }: Pick<ReportField, 'source'>): RecordAlias =>
  source === 'parent' ? 'p' : 'r';

export interface CheckedFilter {
  /** null = the number of children. */
  target: ReportField | null;
  operator: FilterCondition['operator'];
  values: string[];
}

/** A definition whose fields exist, are visible to the caller and fit their use. */
export interface CheckedReport {
  scope: ReportScope;
  join: ReportJoin;
  format: ReportDefinition['format'];
  columns: ReportField[];
  filters: CheckedFilter[];
  logic: string | null;
  where: RawBuilder<boolean> | null;
  usesChildCount: boolean;
  groupings: (ReportField & { dateUnit: ReportDateUnit | null })[];
  summaries: { target: ReportField; fn: ReportSummaryFunction; key: string }[];
  sort: { target: ReportField; dir: 'asc' | 'desc' } | null;
  chart: ReportDefinition['chart'];
  dates: DateContext;
}

/** The number of children of the parent, as a field of the filter engine. */
export const CHILD_COUNT_FIELD: FilterField = {
  apiName: CHILD_COUNT_KEY,
  type: 'number',
  picklistValues: [],
};
const childCount = sql`coalesce(cc.n, 0)`;

export const scopeOf = (scope: ReportScope, source: ReportSource): ObjectScope | null =>
  source === 'parent' ? scope.parent : scope.main;

const isChildCount = (key: string) => key.toLowerCase() === CHILD_COUNT_KEY.toLowerCase();

/** Lookups are shown by the related record's name: only when the caller may read it. */
export const canUse = (scope: ReportScope, { source, field }: ReportField) =>
  canFilterBy(scopeOf(scope, source)!, field);

export const canSortBy = async (scope: ReportScope, target: ReportField) =>
  SORTABLE_FIELD_TYPES.includes(target.field.type) && (await canUse(scope, target));

/** Checks every field, operator and value; 400 with all problems. */
export async function checkReport(
  scope: ReportScope,
  definition: ReportDefinition,
  dates: DateContext,
): Promise<CheckedReport> {
  const errors: FieldError[] = [];
  const find = (key: string, path: string): ReportField | null => {
    const { source, apiName } = parseReportFieldKey(key);
    const field = scopeOf(scope, source)?.fields.find(
      (f) => f.visible && f.apiName.toLowerCase() === apiName.toLowerCase(),
    );
    if (!field) errors.push({ path, code: 'FIELD_UNKNOWN' });
    return field ? { key: reportFieldKey(source, field.apiName), source, field } : null;
  };

  const columns: ReportField[] = [];
  definition.columns.forEach((key, i) => {
    const path = `columns.${i}`;
    const column = find(key, path);
    if (!column) return;
    if (!canBeListColumn(column.field.type)) errors.push({ path, code: 'FIELD_NOT_LIST_COLUMN' });
    else if (columns.some((c) => c.key === column.key)) {
      errors.push({ path, code: 'FIELD_DUPLICATE' });
    } else columns.push(column);
  });

  const filters: CheckedFilter[] = [];
  for (const [i, condition] of definition.conditions.entries()) {
    const at = `conditions.${i}`;
    let target: ReportField | null = null;
    if (isChildCount(condition.field)) {
      if (!scope.parent) {
        errors.push({ path: `${at}.field`, code: 'FIELD_UNKNOWN' });
        continue;
      }
    } else {
      target = find(condition.field, `${at}.field`);
      if (!target) continue;
      if (!(await canUse(scope, target))) {
        errors.push({ path: `${at}.field`, code: 'FIELD_NOT_FILTERABLE' });
        continue;
      }
    }
    const checked = checkFilterCondition(target?.field ?? CHILD_COUNT_FIELD, condition);
    if (checked.ok) filters.push({ target, operator: condition.operator, values: checked.values });
    else {
      const part = checked.code === 'FIELD_NOT_FILTERABLE' ? 'operator' : 'values';
      errors.push({ path: `${at}.${part}`, code: checked.code });
    }
  }
  const logic = filterLogicNode(definition.logic, definition.conditions.length);
  if (!logic.ok) {
    errors.push({ path: 'logic', code: 'FIELD_INVALID', message: logic.error.message });
  }

  const groupings: CheckedReport['groupings'] = [];
  for (const [i, grouping] of definition.groupings.entries()) {
    const path = `groupings.${i}.field`;
    const target = find(grouping.field, path);
    if (!target) continue;
    if (!isReportGroupField(target.field) || !(await canUse(scope, target))) {
      errors.push({ path, code: 'FIELD_INVALID' });
      continue;
    }
    const dateUnit = isReportDateField(target.field) ? (grouping.dateUnit ?? 'day') : null;
    groupings.push({ ...target, dateUnit });
  }

  const summaries: CheckedReport['summaries'] = [];
  definition.summaries.forEach(({ field, fn }, i) => {
    const path = `summaries.${i}.field`;
    const target = find(field, path);
    if (!target) return;
    // A parent's number would be added once per child.
    if (target.source === 'parent' || !isReportSummaryField(target.field)) {
      errors.push({ path, code: 'FIELD_INVALID' });
      return;
    }
    summaries.push({ target, fn, key: reportMeasureKey({ field: target.key, fn }) });
  });

  let sort: CheckedReport['sort'] = null;
  if (definition.sort) {
    const target = find(definition.sort.field, 'sort.field');
    if (target && !(await canSortBy(scope, target))) {
      errors.push({ path: 'sort.field', code: 'FIELD_NOT_SORTABLE' });
    } else if (target) sort = { target, dir: definition.sort.dir };
  }
  if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);

  const chart = definition.chart && {
    type: definition.chart.type,
    measure:
      summaries.find((s) => s.key.toLowerCase() === definition.chart!.measure.toLowerCase())?.key ??
      COUNT_MEASURE,
  };
  const parts = filters.map((f) =>
    f.target
      ? conditionSql({ ...f, field: f.target.field }, dates, aliasOf(f.target))
      : childCountSql(f),
  );
  return {
    scope,
    join: definition.join,
    format: definition.format,
    columns,
    filters,
    logic: definition.logic,
    where: logic.ok ? filterSql(logic.node, parts) : null,
    usesChildCount: filters.some((f) => f.target === null),
    groupings,
    summaries,
    sort,
    chart,
    dates,
  };
}

function childCountSql({ operator, values }: CheckedFilter): RawBuilder<boolean> {
  // The count is never blank.
  if (operator === 'blank') return sql<boolean>`false`;
  if (operator === 'not_blank') return sql<boolean>`true`;
  if (operator === 'neq') return sql<boolean>`(not ${numberSql(childCount, 'eq', values[0]!)})`;
  return numberSql(childCount, operator as Comparison, values[0]!);
}
