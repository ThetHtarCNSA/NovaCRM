import { z } from 'zod';
import type { FieldTypeKey } from './field-types';
import { FILTER_LOGIC_MAX_LENGTH } from './filter-logic';
import { FILTER_LIMITS, type FilterCondition, filterConditionSchema } from './filters';
import type { ListViewStatus } from './list-views';
import type { RecordFieldMeta, RecordFieldValue, RecordLocale } from './records';
import { fiscalQuarterOf, fiscalYearOf } from './relative-dates';

/*
 * Reports (milestone 6-F). A report reads one object, or an object with its
 * parent through a lookup / master-detail field: then a row is a child record
 * with its parent (`inner`), and with `left` also every parent without children.
 *
 * Fields are named by keys: "Amount" is a field of the main (child) object,
 * "parent.Industry" one of the parent, "@childCount" (filters only) the number
 * of children of the parent.
 */

export const REPORT_LIMITS = {
  nameMaxLength: 80,
  descriptionMaxLength: 255,
  maxColumns: 15,
  maxGroupings: 2,
  maxSummaries: 10,
  /** Detail rows on the screen. Summaries and charts always use every row. */
  detailRows: 2_000,
  /** Groups of the last level; more = 422 REPORT_TOO_MANY_GROUPS. */
  maxGroups: 2_000,
  /** A user's private reports. */
  maxPerUser: 200,
  timeoutMs: 15_000,
} as const;

const PARENT_PREFIX = 'parent.';
export const CHILD_COUNT_KEY = '@childCount';

export type ReportSource = 'main' | 'parent';

export const reportFieldKey = (source: ReportSource, apiName: string) =>
  source === 'parent' ? `${PARENT_PREFIX}${apiName}` : apiName;

export function parseReportFieldKey(key: string): { source: ReportSource; apiName: string } {
  return key.toLowerCase().startsWith(PARENT_PREFIX)
    ? { source: 'parent', apiName: key.slice(PARENT_PREFIX.length) }
    : { source: 'main', apiName: key };
}

export const REPORT_FORMATS = ['tabular', 'summary'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export const REPORT_JOINS = ['inner', 'left'] as const;
export type ReportJoin = (typeof REPORT_JOINS)[number];
export const REPORT_FOLDERS = ['private', 'public'] as const;
export type ReportFolder = (typeof REPORT_FOLDERS)[number];
export const REPORT_SUMMARY_FUNCTIONS = ['sum', 'avg', 'min', 'max'] as const;
export type ReportSummaryFunction = (typeof REPORT_SUMMARY_FUNCTIONS)[number];
export const REPORT_DATE_UNITS = ['day', 'month', 'quarter', 'fiscal_year'] as const;
export type ReportDateUnit = (typeof REPORT_DATE_UNITS)[number];
export const REPORT_CHART_TYPES = ['bar', 'horizontal_bar', 'line', 'donut'] as const;
export type ReportChartType = (typeof REPORT_CHART_TYPES)[number];

const GROUPABLE_TYPES: readonly FieldTypeKey[] = [
  'auto_number',
  'text',
  'email',
  'phone',
  'url',
  'picklist',
  'checkbox',
  'lookup',
  'master_detail',
  'date',
  'datetime',
];
export const isReportGroupField = (field: Pick<RecordFieldMeta, 'type'>) =>
  GROUPABLE_TYPES.includes(field.type);
export const isReportDateField = (field: Pick<RecordFieldMeta, 'type'>) =>
  field.type === 'date' || field.type === 'datetime';

const NUMERIC: readonly (FieldTypeKey | null | undefined)[] = ['number', 'currency', 'percent'];
/** Stored numbers (roll-ups too); formula values are computed when read, so they cannot be used. */
export const isReportSummaryField = (
  field: Pick<RecordFieldMeta, 'type' | 'rollUpResultType'>,
): boolean =>
  NUMERIC.includes(field.type === 'roll_up_summary' ? field.rollUpResultType : field.type);

const key = z.string().trim().min(1).max(110);

const definitionShape = {
  objectApiName: z.string().trim().min(1).max(100),
  /** The main object's lookup / master-detail field to the parent; null = one object. */
  relationship: z.string().trim().min(1).max(100).nullable().default(null),
  join: z.enum(REPORT_JOINS).default('inner'),
  format: z.enum(REPORT_FORMATS),
  columns: z.array(key).min(1).max(REPORT_LIMITS.maxColumns),
  conditions: z.array(filterConditionSchema).max(FILTER_LIMITS.maxConditions).default([]),
  logic: z
    .string()
    .trim()
    .max(FILTER_LOGIC_MAX_LENGTH)
    .nullable()
    .default(null)
    .transform((v) => v || null),
  groupings: z
    .array(
      z.strictObject({ field: key, dateUnit: z.enum(REPORT_DATE_UNITS).nullable().default(null) }),
    )
    .max(REPORT_LIMITS.maxGroupings)
    .default([]),
  summaries: z
    .array(z.strictObject({ field: key, fn: z.enum(REPORT_SUMMARY_FUNCTIONS) }))
    .max(REPORT_LIMITS.maxSummaries)
    .default([]),
  /** Order of the detail rows (inside their group). null = newest first. */
  sort: z
    .strictObject({ field: key, dir: z.enum(['asc', 'desc']) })
    .nullable()
    .default(null),
  /** `measure`: "count" or a summary "sum:Amount" (reportMeasureKey()). */
  chart: z
    .strictObject({ type: z.enum(REPORT_CHART_TYPES), measure: z.string().min(1).max(120) })
    .nullable()
    .default(null),
};

export const COUNT_MEASURE = 'count';
export const reportMeasureKey = (s: { field: string; fn: ReportSummaryFunction }) =>
  `${s.fn}:${s.field}`;

/** A share of the whole only makes sense for counts and sums. */
export const isDonutMeasure = (measure: string) =>
  measure === COUNT_MEASURE || measure.startsWith('sum:');

interface Shape {
  relationship: string | null;
  join: ReportJoin;
  format: ReportFormat;
  groupings: { field: string }[];
  summaries: { field: string; fn: ReportSummaryFunction }[];
  chart: { type: ReportChartType; measure: string } | null;
}

function checkShape(d: Shape, ctx: z.RefinementCtx): void {
  const issue = (path: (string | number)[], code: string) =>
    ctx.addIssue({ code: 'custom', path, params: { code } });
  if (d.join === 'left' && d.relationship === null) issue(['join'], 'FIELD_INVALID');
  if (d.format === 'summary' && d.groupings.length === 0) issue(['groupings'], 'FIELD_REQUIRED');
  if (d.format === 'tabular') {
    if (d.groupings.length > 0) issue(['groupings'], 'FIELD_INVALID');
    if (d.chart) issue(['chart'], 'FIELD_INVALID');
  }
  const seen = new Set<string>();
  d.summaries.forEach((s, i) => {
    const measure = reportMeasureKey(s).toLowerCase();
    if (seen.has(measure)) issue(['summaries', i, 'field'], 'FIELD_DUPLICATE');
    seen.add(measure);
  });
  if (
    d.groupings[0]?.field.toLowerCase() === d.groupings[1]?.field.toLowerCase() &&
    d.groupings[1]
  ) {
    issue(['groupings', 1, 'field'], 'FIELD_DUPLICATE');
  }
  if (d.chart) {
    const { type, measure } = d.chart;
    if (measure !== COUNT_MEASURE && !seen.has(measure.toLowerCase())) {
      issue(['chart', 'measure'], 'FIELD_INVALID');
    } else if (type === 'donut' && !isDonutMeasure(measure)) {
      issue(['chart', 'measure'], 'FIELD_INVALID');
    }
  }
}

/** Body of POST /reports/run: a report that is not saved (the builder's preview). */
export const reportDefinitionSchema = z.strictObject(definitionShape).superRefine(checkShape);
export type ReportDefinition = z.output<typeof reportDefinitionSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .default(null)
    .transform((v) => v || null);

/** Body of POST /reports and PUT /reports/:id. Only admins may use the public folder. */
export const saveReportSchema = z
  .strictObject({
    ...definitionShape,
    name: z.string().trim().min(1).max(REPORT_LIMITS.nameMaxLength),
    /** Shown in the English UI; null = `name` in both. */
    nameEn: optionalText(REPORT_LIMITS.nameMaxLength),
    description: optionalText(REPORT_LIMITS.descriptionMaxLength),
    folder: z.enum(REPORT_FOLDERS).default('private'),
  })
  .superRefine(checkShape);
export type SaveReportInput = z.output<typeof saveReportSchema>;

/** Like a list view: needs_fix = a deleted field, no_access = a field the caller may not see. */
export type ReportStatus = ListViewStatus;

export interface ReportCondition extends Omit<FilterCondition, 'field'> {
  field: string | null;
  status: ReportStatus;
}

/** Labels of an object, in both languages. */
export interface ReportObject {
  apiName: string;
  labelJa: string;
  labelEn: string;
}

/** GET /reports/types: what the caller can report on (Allow Reports on, readable). */
export interface ReportType {
  /** The rows: the only object, or the child. */
  object: ReportObject;
  relationship: { apiName: string; labelJa: string; labelEn: string } | null;
  parent: ReportObject | null;
}

/** GET /reports: the caller's private reports and the public ones. */
export interface ReportSummary {
  id: string;
  name: string;
  nameEn: string | null;
  description: string | null;
  folder: ReportFolder;
  format: ReportFormat;
  object: ReportObject;
  parent: ReportObject | null;
  join: ReportJoin;
  /** null = a sample report. In the request's language. */
  ownerName: string | null;
  updatedAt: string;
  editable: boolean;
}

/** GET /reports/:id: the definition as the caller sees it (hidden fields are not named). */
export interface Report extends ReportSummary {
  status: ReportStatus;
  definition: Omit<ReportDefinition, 'conditions'> & { conditions: ReportCondition[] };
}

export interface ReportColumn {
  key: string;
  labelJa: string;
  labelEn: string;
  type: FieldTypeKey;
  /** Shown right-aligned. */
  numeric: boolean;
}

export interface ReportTotals {
  /** Rows; with a parent: child records only (0 for a parent without children). */
  count: number;
  /** Different parents; null for a report on one object. */
  parentCount: number | null;
  /** By reportMeasureKey(). `value` is a decimal string, null without values. */
  summaries: Record<string, RecordFieldValue>;
}

export interface ReportGroup extends ReportTotals {
  /** Stored value (picklist API name, record id, first day of the period); null = blank. */
  value: string | null;
  label: string | null;
  groups: ReportGroup[];
}

export interface ReportRow {
  /** null: a parent without children. */
  id: string | null;
  parentId: string | null;
  /** Values of the groupings, as ReportGroup.value. */
  group: (string | null)[];
  /** By column key. */
  cells: Record<string, RecordFieldValue>;
}

export interface ReportResult {
  object: ReportObject;
  parent: ReportObject | null;
  columns: ReportColumn[];
  groupings: { key: string; labelJa: string; labelEn: string; dateUnit: ReportDateUnit | null }[];
  summaries: { key: string; fn: ReportSummaryFunction; labelJa: string; labelEn: string }[];
  /** The first rows only (REPORT_LIMITS.detailRows). */
  rows: ReportRow[];
  /** All rows of the report. */
  rowCount: number;
  truncated: boolean;
  groups: ReportGroup[];
  totals: ReportTotals;
  chart: ReportDefinition['chart'];
}

/** GET /metadata/objects/:object/fields/:field/reports: what deleting the field changes. */
export interface FieldReportUsage {
  id: string;
  name: string;
  folder: ReportFolder;
  ownerName: string | null;
  /** The report needs fixing after the delete (filter, grouping or relationship). */
  breaks: boolean;
}

/** The name of a period that starts on `day`: 「2026年4月」「2026年度 第1四半期」「2026年度」. */
export function periodLabel(
  day: string,
  unit: ReportDateUnit,
  fiscalYearStartMonth: number,
  locale: RecordLocale,
): string {
  const [y, m, d] = day.split('-') as [string, string, string];
  const ja = locale === 'ja';
  const year = fiscalYearOf(day, fiscalYearStartMonth);
  switch (unit) {
    case 'day':
      return ja ? `${y}/${m}/${d}` : `${m}/${d}/${y}`;
    case 'month':
      return ja ? `${y}年${Number(m)}月` : `${m}/${y}`;
    case 'quarter': {
      const quarter = fiscalQuarterOf(day, fiscalYearStartMonth);
      return ja ? `${year}年度 第${quarter}四半期` : `FY${year} Q${quarter}`;
    }
    case 'fiscal_year':
      return ja ? `${year}年度` : `FY${year}`;
  }
}
