import {
  COUNT_MEASURE,
  type Dashboard,
  type DashboardComponent,
  type DashboardComponentResult,
  type DashboardComponentType,
  isDashboardChart,
  isDonutMeasure,
  type ReportFolder,
  type ReportGroup,
  type ReportResult,
  type ReportSummary,
  type ReportSummaryFunction,
  type SaveDashboardRequest,
} from '@novacrm/shared';
import { type GridItem, readingOrder } from './dashboard-grid';

/* Dashboards (milestone 6-G), free of React for unit tests. */

export const DASHBOARDS_PATH = '/dashboards';
export const dashboardPath = (id: string) => `${DASHBOARDS_PATH}/${encodeURIComponent(id)}`;

export const dashboardName = (d: { name: string; nameEn: string | null }, locale: string) =>
  locale === 'en' && d.nameEn ? d.nameEn : d.name;
export const componentTitle = (c: { title: string; titleEn: string | null }, locale: string) =>
  locale === 'en' && c.titleEn ? c.titleEn : c.title;

/** Components of one dashboard that run at the same time (the API has 10 database connections). */
export const RUN_CONCURRENCY = 4;

/** Runs `work` for every item, at most `limit` at a time, in order. */
export async function runLimited<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** 「最終更新」: the oldest result, so nothing shown is older than the time says. */
export function lastUpdated(results: readonly Pick<DashboardComponentResult, 'ranAt'>[]) {
  return results.length === 0
    ? null
    : results.map((r) => r.ranAt).reduce((a, b) => (a < b ? a : b));
}

/** The number of a KPI; a sum of no records is 0, an average of none has no value. */
export function kpiText(result: Pick<ReportResult, 'totals'>, measure: string): string | null {
  if (measure === COUNT_MEASURE) return result.totals.count.toLocaleString('en-US');
  const display = result.totals.summaries[measure]?.display ?? null;
  return display ?? (measure.startsWith('sum:') ? '0' : null);
}

export const groupValue = (group: ReportGroup, measure: string): string | null =>
  measure === COUNT_MEASURE
    ? group.count.toLocaleString('en-US')
    : (group.summaries[measure]?.display ?? null);

// --- editor ---------------------------------------------------------------------------

export interface ComponentForm extends GridItem {
  /** null = not saved yet. */
  id: string | null;
  title: string;
  titleEn: string;
  /** '' = none (the report was deleted or is hidden). */
  reportId: string;
  measure: string;
}

export interface DashboardForm {
  name: string;
  nameEn: string;
  description: string;
  folder: ReportFolder;
  components: ComponentForm[];
}

export const componentForm = (c: DashboardComponent): ComponentForm => ({
  key: c.id,
  id: c.id,
  type: c.type,
  title: c.title,
  titleEn: c.titleEn ?? '',
  reportId: c.report?.id ?? '',
  measure: c.measure,
  x: c.x,
  y: c.y,
  w: c.w,
  h: c.h,
});

export const dashboardForm = (d: Dashboard | null): DashboardForm => ({
  name: d?.name ?? '',
  nameEn: d?.nameEn ?? '',
  description: d?.description ?? '',
  folder: d?.folder ?? 'private',
  components: d?.components.map(componentForm) ?? [],
});

/** Components in reading order, as sent: error paths "components.N.…" use the same order. */
export const orderedComponents = (form: DashboardForm) => readingOrder(form.components);

export const dashboardBody = (form: DashboardForm): SaveDashboardRequest => ({
  name: form.name,
  nameEn: form.nameEn,
  description: form.description,
  folder: form.folder,
  components: orderedComponents(form).map((c) => ({
    ...(c.id === null ? {} : { id: c.id }),
    type: c.type,
    title: c.title,
    titleEn: c.titleEn,
    reportId: c.reportId,
    measure: c.type === 'table' ? COUNT_MEASURE : c.measure,
    x: c.x,
    y: c.y,
    w: c.w,
    h: c.h,
  })),
});

/** Messages by component key from the API's field errors ("components.2.reportId"). */
export function componentErrors(
  form: DashboardForm,
  fieldErrors: Record<string, string>,
): Record<string, string> {
  const ordered = orderedComponents(form);
  const found: Record<string, string> = {};
  for (const [path, text] of Object.entries(fieldErrors)) {
    const key = ordered[Number(/^components\.(\d+)\./.exec(path)?.[1] ?? NaN)]?.key;
    if (key !== undefined) found[key] ??= text;
  }
  return found;
}

/** Reports a component can use: grouped ones for charts, public ones for a public dashboard. */
export const reportChoices = (
  reports: readonly ReportSummary[],
  type: DashboardComponentType,
  folder: ReportFolder,
) =>
  reports.filter(
    (r) =>
      (!isDashboardChart(type) || r.format === 'summary') &&
      (folder === 'private' || r.folder === 'public'),
  );

/** "sum:Amount" → its parts; "count" → no field. */
export function measureParts(measure: string): { fn: ReportSummaryFunction; field: string } {
  if (measure === COUNT_MEASURE) return { fn: 'sum', field: '' };
  const at = measure.indexOf(':');
  return { fn: measure.slice(0, at) as ReportSummaryFunction, field: measure.slice(at + 1) };
}

/** A donut shows shares of a whole: only counts and sums. */
export const measureOf = (
  type: DashboardComponentType,
  fn: ReportSummaryFunction,
  field: string,
): string => {
  if (field === '') return COUNT_MEASURE;
  const measure = `${fn}:${field}`;
  return type === 'donut' && !isDonutMeasure(measure) ? `sum:${field}` : measure;
};
