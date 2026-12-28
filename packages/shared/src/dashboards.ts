import { z } from 'zod';
import {
  COUNT_MEASURE,
  isDonutMeasure,
  REPORT_FOLDERS,
  REPORT_SUMMARY_FUNCTIONS,
  type ReportFolder,
  type ReportResult,
  type ReportStatus,
} from './reports';

/*
 * Dashboards (milestone 6-G): 1–12 components on a grid, each showing one
 * saved report. A dashboard always runs as the user who looks at it.
 */

export const DASHBOARD_LIMITS = {
  nameMaxLength: 80,
  descriptionMaxLength: 255,
  titleMaxLength: 80,
  maxComponents: 12,
  /** A user's private dashboards. */
  maxPerUser: 50,
  /** Rows of a table component. */
  tableRows: 20,
  /** A component's result is reused for this long (per user), unless 「更新」 is clicked. */
  cacheSeconds: 300,
} as const;

export const DASHBOARD_COMPONENT_TYPES = [
  'kpi',
  'bar',
  'horizontal_bar',
  'line',
  'donut',
  'table',
] as const;
export type DashboardComponentType = (typeof DASHBOARD_COMPONENT_TYPES)[number];

export const isDashboardChart = (
  type: DashboardComponentType,
): type is Exclude<DashboardComponentType, 'kpi' | 'table'> => type !== 'kpi' && type !== 'table';

/** The grid: 12 columns; rows are added as needed. */
export const DASHBOARD_GRID = { columns: 12, maxHeight: 12, maxRows: 200 } as const;

/** Place on the grid, in cells from the top left (0, 0). */
export interface GridBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The smallest size in which a component can still be read. */
export const minComponentSize = (type: DashboardComponentType): { w: number; h: number } =>
  type === 'kpi' ? { w: 2, h: 2 } : { w: 3, h: 4 };

export const boxesOverlap = (a: GridBox, b: GridBox): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const MEASURE = new RegExp(`^(?:${COUNT_MEASURE}|(?:${REPORT_SUMMARY_FUNCTIONS.join('|')}):.+)$`);
const cell = (min: number, max: number) => z.number().int().min(min).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .default(null)
    .transform((v) => v || null);

export const dashboardComponentSchema = z.strictObject({
  /** An existing component of the dashboard keeps its id; without one it is new. */
  id: z.uuid().optional(),
  type: z.enum(DASHBOARD_COMPONENT_TYPES),
  title: z.string().trim().min(1).max(DASHBOARD_LIMITS.titleMaxLength),
  /** Shown in the English UI; null = `title` in both. */
  titleEn: optionalText(DASHBOARD_LIMITS.titleMaxLength),
  reportId: z.uuid(),
  /** "count" or a number field of the report "sum:Amount" (reportMeasureKey()). Not used by tables. */
  measure: z.string().trim().max(120).regex(MEASURE).default(COUNT_MEASURE),
  x: cell(0, DASHBOARD_GRID.columns - 1),
  y: cell(0, DASHBOARD_GRID.maxRows),
  w: cell(1, DASHBOARD_GRID.columns),
  h: cell(1, DASHBOARD_GRID.maxHeight),
});
export type DashboardComponentInput = z.output<typeof dashboardComponentSchema>;

/** Body of POST /dashboards and PUT /dashboards/:id. Only admins may use the public folder. */
export const saveDashboardSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(DASHBOARD_LIMITS.nameMaxLength),
    nameEn: optionalText(DASHBOARD_LIMITS.nameMaxLength),
    description: optionalText(DASHBOARD_LIMITS.descriptionMaxLength),
    folder: z.enum(REPORT_FOLDERS).default('private'),
    components: z.array(dashboardComponentSchema).min(1).max(DASHBOARD_LIMITS.maxComponents),
  })
  .superRefine(({ components }, ctx) => {
    const issue = (i: number, key: string, code: string) =>
      ctx.addIssue({ code: 'custom', path: ['components', i, key], params: { code } });
    const ids = new Set<string>();
    components.forEach((c, i) => {
      const min = minComponentSize(c.type);
      if (c.w < min.w || c.x + c.w > DASHBOARD_GRID.columns) issue(i, 'w', 'FIELD_INVALID');
      if (c.h < min.h) issue(i, 'h', 'FIELD_INVALID');
      if (components.some((other, j) => j < i && boxesOverlap(c, other))) {
        issue(i, 'x', 'DASHBOARD_COMPONENTS_OVERLAP');
      }
      if (c.type === 'donut' && !isDonutMeasure(c.measure)) issue(i, 'measure', 'FIELD_INVALID');
      if (c.id !== undefined) {
        if (ids.has(c.id)) issue(i, 'id', 'FIELD_DUPLICATE');
        ids.add(c.id);
      }
    });
  });
export type SaveDashboardRequest = z.input<typeof saveDashboardSchema>;
export type SaveDashboardInput = z.output<typeof saveDashboardSchema>;

export interface DashboardSummary {
  id: string;
  name: string;
  nameEn: string | null;
  description: string | null;
  folder: ReportFolder;
  /** null = the sample dashboard. In the request's language. */
  ownerName: string | null;
  updatedAt: string;
  editable: boolean;
  /** The tenant's default for the home page: it cannot be deleted or made private. */
  isDefault: boolean;
}

/** GET /dashboards: the caller's private dashboards and the public ones. */
export interface DashboardList {
  dashboards: DashboardSummary[];
  /** What the caller chose for the home page; null = the default. */
  chosenId: string | null;
  /** What the home page shows: the choice, else the default; null = there is none. */
  homeId: string | null;
}

export interface DashboardComponent extends GridBox {
  id: string;
  type: DashboardComponentType;
  title: string;
  titleEn: string | null;
  measure: string;
  /**
   * needs_fix = the report or the number field was deleted; no_access = the
   * viewer may not see the report or the field. Then `report` can be null.
   */
  status: ReportStatus;
  report: { id: string; name: string; nameEn: string | null } | null;
}

/** GET /dashboards/:id, as the caller sees it. */
export interface Dashboard extends DashboardSummary {
  /** From top to bottom, left to right. */
  components: DashboardComponent[];
}

/** GET /dashboards/:id/components/:componentId/run (`?refresh=1` skips the cache). */
export interface DashboardComponentResult {
  /** When the report ran: earlier than now for a cached result. */
  ranAt: string;
  /** The report with the component's measure; detail rows only for tables. */
  result: ReportResult;
}

/** PUT /dashboards/home (null = follow the default) and PUT /dashboards/default (admins). */
export const chooseDashboardSchema = z.strictObject({ dashboardId: z.uuid().nullable() });
export const defaultDashboardSchema = z.strictObject({ dashboardId: z.uuid() });
export type ChooseDashboardInput = z.output<typeof chooseDashboardSchema>;
export type DefaultDashboardInput = z.output<typeof defaultDashboardSchema>;

/** GET /reports/:id/dashboards: shown before the report is deleted. */
export interface ReportDashboardUsage {
  /** Dashboards of every user. */
  count: number;
  /** Only those the caller can open. */
  dashboards: { id: string; name: string; nameEn: string | null }[];
}
