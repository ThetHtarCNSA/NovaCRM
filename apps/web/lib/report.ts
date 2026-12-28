import {
  canBeListColumn,
  CHILD_COUNT_KEY,
  COUNT_MEASURE,
  isDonutMeasure,
  isReportDateField,
  isReportGroupField,
  isReportSummaryField,
  type RecordDescribeField,
  type RecordObjectDescribe,
  type Report,
  REPORT_LIMITS,
  type ReportChartType,
  type ReportDateUnit,
  reportFieldKey,
  type ReportFolder,
  type ReportFormat,
  type ReportGroup,
  type ReportJoin,
  reportMeasureKey,
  type ReportObject,
  type ReportResult,
  type ReportSource,
  type ReportSummaryFunction,
  type ReportType,
} from '@novacrm/shared';
import { localizedLabel } from './labels';
import { canFilterField, conditionForms, type ConditionForm, filterBody } from './list-view';

/*
 * Reports without React: paths, the builder's form and the chart's data. The
 * rules themselves are in packages/shared (reports.ts) and checked by the API.
 */

export const REPORTS_PATH = '/reports';
export const reportPath = (id: string) => `${REPORTS_PATH}/${encodeURIComponent(id)}`;

/** What a report is about; also the query of /reports/new. */
export interface ReportTarget {
  objectApiName: string;
  relationship: string | null;
  join: ReportJoin;
}

/** The choices of 「レポートタイプ」: an object, or a parent with (or without) its children. */
export function targetChoices(
  types: readonly ReportType[],
): (ReportTarget & { type: ReportType })[] {
  return types.flatMap((type) => {
    const target = {
      type,
      objectApiName: type.object.apiName,
      relationship: type.relationship?.apiName ?? null,
    };
    return type.relationship
      ? [
          { ...target, join: 'inner' as const },
          { ...target, join: 'left' as const },
        ]
      : [{ ...target, join: 'inner' as const }];
  });
}

export function newReportHref(target: ReportTarget): string {
  const query = new URLSearchParams({ object: target.objectApiName });
  if (target.relationship) {
    query.set('via', target.relationship);
    query.set('join', target.join);
  }
  return `${REPORTS_PATH}/new?${query}`;
}

type Text = (key: 'typeInner' | 'typeLeft', values: { parent: string; child: string }) => string;

/** 「取引先」「取引先と商談」「取引先と商談 (有無を問わない)」 */
export function reportTypeLabel(
  report: { object: ReportObject; parent: ReportObject | null; join: ReportJoin },
  locale: string,
  t: Text,
): string {
  const child = localizedLabel(report.object, locale);
  if (!report.parent) return child;
  const parent = localizedLabel(report.parent, locale);
  return t(report.join === 'left' ? 'typeLeft' : 'typeInner', { parent, child });
}

export const reportName = (report: { name: string; nameEn: string | null }, locale: string) =>
  locale === 'en' ? (report.nameEn ?? report.name) : report.name;

// --- builder ------------------------------------------------------------------------------

export interface ReportForm {
  name: string;
  nameEn: string;
  description: string;
  folder: ReportFolder;
  format: ReportFormat;
  columns: string[];
  conditions: ConditionForm[];
  logic: string;
  /** '' = none. */
  groupings: { field: string; dateUnit: ReportDateUnit }[];
  summaries: { field: string; fn: ReportSummaryFunction }[];
  sortField: string;
  sortDir: 'asc' | 'desc';
  chartType: ReportChartType | '';
  measure: string;
}

type Describe = Pick<RecordObjectDescribe, 'labelJa' | 'labelEn' | 'fields' | 'listColumns'>;

/** The fields of both objects, named by their report key; labels say the object when there are two. */
export function reportFieldChoices(main: Describe, parent: Describe | null) {
  const of = (source: ReportSource, describe: Describe): RecordDescribeField[] =>
    describe.fields.map((f) => ({
      ...f,
      apiName: reportFieldKey(source, f.apiName),
      labelJa: parent ? `${describe.labelJa}: ${f.labelJa}` : f.labelJa,
      labelEn: parent ? `${describe.labelEn}: ${f.labelEn}` : f.labelEn,
    }));
  const mainFields = of('main', main);
  const fields = parent ? [...of('parent', parent), ...mainFields] : mainFields;
  const filter = fields.filter(canFilterField);
  const name = main.fields.find((f) => f.isNameField);
  if (parent && name) {
    filter.unshift({
      ...name,
      apiName: CHILD_COUNT_KEY,
      type: 'number',
      picklistValues: [],
      labelJa: `${main.labelJa}の件数`,
      labelEn: `Number of ${main.labelEn}`,
    });
  }
  return {
    filter,
    column: fields.filter((f) => canBeListColumn(f.type)),
    group: fields.filter((f) => isReportGroupField(f) && f.relatedObject?.readable !== false),
    summary: mainFields.filter(isReportSummaryField),
    sort: fields.filter((f) => f.sortable),
  };
}

const NO_GROUPING = { field: '', dateUnit: 'month' } as const;

export function reportForm(
  report: Report | null,
  main: Describe,
  parent: Describe | null,
): ReportForm {
  if (!report) {
    return {
      name: '',
      nameEn: '',
      description: '',
      folder: 'private',
      format: 'tabular',
      columns: [...(parent ? [reportFieldKey('parent', 'Name')] : []), ...main.listColumns],
      conditions: [],
      logic: '',
      groupings: [{ ...NO_GROUPING }, { ...NO_GROUPING }],
      summaries: [],
      sortField: '',
      sortDir: 'asc',
      chartType: '',
      measure: COUNT_MEASURE,
    };
  }
  const { definition: d } = report;
  return {
    name: report.name,
    nameEn: report.nameEn ?? '',
    description: report.description ?? '',
    folder: report.folder,
    format: d.format,
    columns: d.columns,
    conditions: conditionForms(d.conditions),
    logic: d.logic ?? '',
    groupings: [0, 1].map((i) => {
      const g = d.groupings[i];
      return { field: g?.field ?? '', dateUnit: g?.dateUnit ?? NO_GROUPING.dateUnit };
    }),
    summaries: d.summaries,
    sortField: d.sort?.field ?? '',
    sortDir: d.sort?.dir ?? 'asc',
    chartType: d.chart?.type ?? '',
    measure: d.chart?.measure ?? COUNT_MEASURE,
  };
}

/** Values a chart can show: the count and the chosen summaries; for a donut only shares. */
export const chartMeasures = (form: Pick<ReportForm, 'summaries' | 'chartType'>) =>
  [COUNT_MEASURE, ...new Set(form.summaries.map(reportMeasureKey))].filter(
    (m) => form.chartType !== 'donut' || isDonutMeasure(m),
  );

/** Body of POST /reports/run. The chart falls back to the count when its summary was removed. */
export function definitionBody(
  form: ReportForm,
  target: ReportTarget,
  choices: ReturnType<typeof reportFieldChoices>,
) {
  const summary = form.format === 'summary';
  const measure = chartMeasures(form).includes(form.measure) ? form.measure : COUNT_MEASURE;
  return {
    ...target,
    format: form.format,
    columns: form.columns,
    ...filterBody(form, choices.filter),
    groupings: summary
      ? form.groupings
          .filter((g) => g.field !== '')
          .map((g) => {
            const field = choices.group.find((f) => f.apiName === g.field);
            return {
              field: g.field,
              dateUnit: field && isReportDateField(field) ? g.dateUnit : null,
            };
          })
      : [],
    summaries: form.summaries,
    sort: form.sortField ? { field: form.sortField, dir: form.sortDir } : null,
    chart: summary && form.chartType ? { type: form.chartType, measure } : null,
  };
}

/** Body of POST /reports and PUT /reports/:id. */
export const reportBody = (
  form: ReportForm,
  target: ReportTarget,
  choices: ReturnType<typeof reportFieldChoices>,
) => ({
  ...definitionBody(form, target, choices),
  name: form.name.trim(),
  nameEn: form.nameEn.trim() || null,
  description: form.description.trim() || null,
  folder: form.folder,
});

/** The first number field that is not summarized yet, else the first one. */
export function nextSummary(
  form: Pick<ReportForm, 'summaries'>,
  fields: readonly RecordDescribeField[],
): ReportForm['summaries'][number] | null {
  if (form.summaries.length >= REPORT_LIMITS.maxSummaries) return null;
  const used = new Set(form.summaries.map(reportMeasureKey));
  for (const fn of ['sum', 'avg', 'min', 'max'] as const) {
    const field = fields.find((f) => !used.has(reportMeasureKey({ field: f.apiName, fn })));
    if (field) return { field: field.apiName, fn };
  }
  return null;
}

// --- chart --------------------------------------------------------------------------------

/** Bars that stay readable; the largest ones are shown. */
export const CHART_MAX_BARS = 30;
/** Slices with their own color, then 「その他」. */
export const CHART_MAX_SLICES = 7;

export interface ChartPoint {
  key: string;
  /** null = blank. */
  label: string | null;
  value: number;
  display: string;
}

export interface ChartData {
  points: ChartPoint[];
  /** Donut: what is left after the largest slices. */
  other: number;
  notes: ('topOnly' | 'notPositive')[];
}

const valueOf = (group: ReportGroup, measure: string) =>
  measure === COUNT_MEASURE
    ? { value: group.count, display: group.count.toLocaleString('en-US') }
    : {
        value: Number(group.summaries[measure]?.value ?? NaN),
        display: group.summaries[measure]?.display ?? '',
      };

/** The first grouping as chart points, in the order of the report. Groups without a value are left out. */
export function chartData(
  result: Pick<ReportResult, 'groups' | 'groupings'>,
  chart: { type: ReportChartType; measure: string },
): ChartData {
  const notes: ChartData['notes'] = [];
  let points = result.groups.flatMap((g): ChartPoint[] => {
    const { value, display } = valueOf(g, chart.measure);
    return Number.isNaN(value) ? [] : [{ key: g.value ?? '', label: g.label, value, display }];
  });
  let other = 0;
  if (chart.type === 'donut') {
    const positive = points.filter((p) => p.value > 0);
    if (positive.length < points.length) notes.push('notPositive');
    const largest = [...positive].sort((a, b) => b.value - a.value);
    const kept = largest.slice(0, CHART_MAX_SLICES);
    other = largest.slice(kept.length).reduce((sum, p) => sum + p.value, 0);
    points = kept;
  } else if (
    points.length > CHART_MAX_BARS &&
    !(chart.type === 'line' && result.groupings[0]?.dateUnit)
  ) {
    const largest = new Set([...points].sort((a, b) => b.value - a.value).slice(0, CHART_MAX_BARS));
    points = points.filter((p) => largest.has(p));
    notes.push('topOnly');
  }
  return { points, other, notes };
}

/** Axis ticks: in full under 10,000, compact above (1,200万 / 12M). */
export function axisTick(value: number, locale: string): string {
  const compact = Math.abs(value) >= 10_000;
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ja-JP', {
    notation: compact ? 'compact' : 'standard',
    maximumFractionDigits: compact ? 1 : 2,
  }).format(value);
}
