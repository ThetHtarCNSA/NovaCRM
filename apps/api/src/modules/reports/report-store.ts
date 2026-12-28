import {
  canBeListColumn,
  checkFilterCondition,
  CHILD_COUNT_KEY,
  COUNT_MEASURE,
  isReportGroupField,
  isReportSummaryField,
  type Report,
  type ReportCondition,
  type ReportDefinition,
  reportFieldKey,
  reportMeasureKey,
  type ReportSource,
  type ReportStatus,
  type SaveReportInput,
  filterLogicNode,
} from '@novacrm/shared';
import type { Insertable, Selectable, Transaction } from 'kysely';
import type { AuthContext } from '../../common/http';
import type {
  Database,
  ReportColumnsTable,
  ReportFiltersTable,
  ReportGroupingsTable,
  ReportsTable,
  ReportSummariesTable,
} from '../../database/database';
import {
  canSortBy,
  canUse,
  type CheckedReport,
  CHILD_COUNT_FIELD,
  type ReportField,
  type ReportScope,
  scopeOf,
} from './report-definition';

export type ReportsRow = Selectable<ReportsTable>;

export interface StoredReport {
  row: ReportsRow;
  columns: Selectable<ReportColumnsTable>[];
  filters: Selectable<ReportFiltersTable>[];
  groupings: Selectable<ReportGroupingsTable>[];
  summaries: Selectable<ReportSummariesTable>[];
}

const PARTS = ['report_columns', 'report_filters', 'report_groupings', 'report_summaries'] as const;

/** The caller's private reports and the public ones (or only `id`). A colleague's private report is unknown, to admins too. */
export function visibleReports(trx: Transaction<Database>, auth: AuthContext, id?: string) {
  const query = trx
    .selectFrom('reports')
    .selectAll('reports')
    .where((eb) => eb.or([eb('folder', '=', 'public'), eb('owner_id', '=', auth.userId)]));
  return id === undefined ? query : query.where('reports.id', '=', id);
}

export async function loadParts(
  trx: Transaction<Database>,
  row: ReportsRow,
): Promise<StoredReport> {
  const [columns, filters, groupings, summaries] = [
    await trx
      .selectFrom('report_columns')
      .selectAll()
      .where('report_id', '=', row.id)
      .orderBy('position')
      .execute(),
    await trx
      .selectFrom('report_filters')
      .selectAll()
      .where('report_id', '=', row.id)
      .orderBy('position')
      .execute(),
    await trx
      .selectFrom('report_groupings')
      .selectAll()
      .where('report_id', '=', row.id)
      .orderBy('position')
      .execute(),
    await trx
      .selectFrom('report_summaries')
      .selectAll()
      .where('report_id', '=', row.id)
      .orderBy('position')
      .execute(),
  ];
  return { row, columns, filters, groupings, summaries };
}

/**
 * The stored definition as the caller sees it. Hidden columns, summaries and
 * the order are left out; a filter, grouping or relationship that cannot be
 * used gives the status, and the report is not run then (never other data
 * than the report says).
 */
export async function describeStored(
  scope: ReportScope,
  stored: StoredReport,
): Promise<Pick<Report, 'definition' | 'status'>> {
  const { row } = stored;
  const statuses: ReportStatus[] = [];
  const find = (source: ReportSource, id: string | null): ReportField | null => {
    const field = scopeOf(scope, source)?.fields.find((f) => f.id === id);
    return field ? { key: reportFieldKey(source, field.apiName), source, field } : null;
  };
  const visible = (source: ReportSource, id: string | null) => {
    const found = find(source, id);
    return found?.field.visible ? found : null;
  };

  if (row.has_parent) {
    if (row.relationship_field_id === null || !scope.relationship) statuses.push('needs_fix');
    else if (!scope.relationship.visible) statuses.push('no_access');
  }

  const conditions: ReportCondition[] = [];
  for (const { source, field_id, child_count, operator, filter_values: values } of stored.filters) {
    let status: ReportStatus = 'needs_fix';
    let key: string | null;
    if (child_count) {
      key = CHILD_COUNT_KEY;
      if (scope.parent && checkFilterCondition(CHILD_COUNT_FIELD, { operator, values }).ok) {
        status = 'ok';
      }
    } else {
      const found = find(source, field_id);
      if (found && !(await canUse(scope, found))) status = 'no_access';
      else if (found && checkFilterCondition(found.field, { operator, values }).ok) status = 'ok';
      key = found?.field.visible ? found.key : null;
    }
    // The value could tell something about a field the caller cannot see.
    conditions.push({ field: key, operator, values: status === 'no_access' ? [] : values, status });
    statuses.push(status);
  }
  if (!filterLogicNode(row.filter_logic, conditions.length).ok) statuses.push('needs_fix');

  const groupings: ReportDefinition['groupings'] = [];
  for (const { source, field_id, date_unit } of stored.groupings) {
    const found = find(source, field_id);
    if (!found || !isReportGroupField(found.field)) statuses.push('needs_fix');
    else if (!(await canUse(scope, found))) statuses.push('no_access');
    else groupings.push({ field: found.key, dateUnit: date_unit });
  }

  const summaries = stored.summaries.flatMap(({ source, field_id, fn }) => {
    const found = visible(source, field_id);
    return found && isReportSummaryField(found.field) ? [{ field: found.key, fn }] : [];
  });
  const sort = visible(row.sort_source, row.sort_field_id);
  const columns = stored.columns.flatMap(({ source, field_id }) => {
    const found = visible(source, field_id);
    return found && canBeListColumn(found.field.type) ? [found.key] : [];
  });

  let chart: ReportDefinition['chart'] = null;
  if (row.chart_type && row.chart_fn) {
    const { chart_fn: fn } = row;
    const field = visible(row.chart_source, row.chart_field_id);
    const measure = fn === 'count' ? fn : field && reportMeasureKey({ field: field.key, fn });
    if (measure === COUNT_MEASURE || summaries.some((s) => reportMeasureKey(s) === measure)) {
      chart = { type: row.chart_type, measure: measure! };
    }
  }

  return {
    status: statuses.includes('needs_fix')
      ? 'needs_fix'
      : statuses.includes('no_access')
        ? 'no_access'
        : 'ok',
    definition: {
      objectApiName: scope.main.object.api_name,
      relationship: scope.relationship?.visible ? scope.relationship.apiName : null,
      join: row.join_type,
      format: row.format,
      columns: columns.length > 0 ? columns : ['Name'],
      conditions,
      logic: row.filter_logic,
      groupings,
      summaries,
      sort: sort && (await canSortBy(scope, sort)) ? { field: sort.key, dir: row.sort_dir } : null,
      chart,
    },
  };
}

/** Column values of `reports` for a checked definition. */
export function reportRow(input: SaveReportInput, checked: CheckedReport) {
  const { scope, sort, chart } = checked;
  const measure = checked.summaries.find((s) => s.key === chart?.measure);
  return {
    object_id: scope.main.object.id,
    has_parent: scope.relationship !== null,
    relationship_field_id: scope.relationship?.id ?? null,
    join_type: checked.join,
    folder: input.folder,
    name: input.name,
    name_en: input.nameEn,
    description: input.description,
    format: checked.format,
    filter_logic: checked.logic,
    sort_source: sort?.target.source ?? 'main',
    sort_field_id: sort?.target.field.id ?? null,
    sort_dir: sort?.dir ?? 'asc',
    chart_type: chart?.type ?? null,
    chart_fn: chart ? (measure?.fn ?? 'count') : null,
    chart_source: measure?.target.source ?? 'main',
    chart_field_id: measure?.target.field.id ?? null,
  } satisfies Partial<Insertable<ReportsTable>>;
}

/** Replaces the columns, filters, groupings and summaries. */
export async function saveParts(
  trx: Transaction<Database>,
  tenantId: string,
  reportId: string,
  report: CheckedReport,
): Promise<void> {
  for (const table of PARTS) {
    await trx.deleteFrom(table).where('report_id', '=', reportId).execute();
  }
  const part = (index: number, target: ReportField | null) => ({
    tenant_id: tenantId,
    report_id: reportId,
    position: index + 1,
    source: target?.source ?? ('main' as const),
  });
  await trx
    .insertInto('report_columns')
    .values(report.columns.map((c, i) => ({ ...part(i, c), field_id: c.field.id })))
    .execute();
  if (report.filters.length > 0) {
    await trx
      .insertInto('report_filters')
      .values(
        report.filters.map((f, i) => ({
          ...part(i, f.target),
          field_id: f.target?.field.id ?? null,
          child_count: f.target === null,
          operator: f.operator,
          filter_values: JSON.stringify(f.values),
        })),
      )
      .execute();
  }
  if (report.groupings.length > 0) {
    await trx
      .insertInto('report_groupings')
      .values(
        report.groupings.map((g, i) => ({
          ...part(i, g),
          field_id: g.field.id,
          date_unit: g.dateUnit,
        })),
      )
      .execute();
  }
  if (report.summaries.length > 0) {
    await trx
      .insertInto('report_summaries')
      .values(
        report.summaries.map((s, i) => ({
          ...part(i, s.target),
          field_id: s.target.field.id,
          fn: s.fn,
        })),
      )
      .execute();
  }
}
