import { Injectable } from '@nestjs/common';
import {
  COUNT_MEASURE,
  type Dashboard,
  DASHBOARD_LIMITS,
  type DashboardComponent,
  type DashboardComponentResult,
  type DashboardList,
  type DashboardSummary,
  formatUserName,
  isDashboardChart,
  isReportSummaryField,
  parseReportFieldKey,
  type RecordLocale,
  type ReportDashboardUsage,
  type ReportDefinition,
  reportMeasureKey,
  type ReportStatus,
  type ReportSummaryFunction,
  type SaveDashboardInput,
} from '@novacrm/shared';
import type { Selectable } from 'kysely';
import { AppError, type FieldError } from '../../common/app-error';
import type { DashboardComponentsTable, DashboardsTable } from '../../database/database';
import { TenantDbService } from '../../database/tenant-db.service';
import { REPORT_STATUS_ERRORS, ReportsService } from '../reports/reports.service';
import { loadDateContext } from '../tenants/date-context';
import { DashboardCache } from './dashboard-cache';

type DashboardRow = Selectable<DashboardsTable>;
type ComponentRow = Selectable<DashboardComponentsTable>;
type OpenReport = Awaited<ReturnType<ReportsService['open']>>;

const localeOf = (locale: string | undefined): RecordLocale => (locale === 'en' ? 'en' : 'ja');

/** A component as the caller sees it, and its report when that can run. */
interface OpenComponent {
  view: DashboardComponent;
  open: OpenReport | null;
}

/**
 * Dashboards (milestone 6-G). A dashboard gives no access: every component is
 * its report run as the caller (ReportsService: object permissions, FLS, RLS).
 * What the caller may not see is a component with the status no_access.
 *
 * Folders work as for reports: everybody makes private dashboards, only admins
 * save, change and delete public ones. A public dashboard may only use public
 * reports. The tenant's default is always public and cannot be deleted.
 */
@Injectable()
export class DashboardsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly reports: ReportsService,
    private readonly cache: DashboardCache,
  ) {}

  async list(locale?: string): Promise<DashboardList> {
    const trx = this.tenantDb.trx();
    const rows = await this.visible()
      .leftJoin('users as u', 'u.id', 'dashboards.owner_id')
      .select(['u.last_name', 'u.first_name'])
      .orderBy('dashboards.name')
      .orderBy('dashboards.id')
      .execute();
    const defaultId = await this.defaultId();
    const choice = await trx
      .selectFrom('user_home_settings')
      .select('dashboard_id')
      .where('user_id', '=', this.tenantDb.auth().userId)
      .executeTakeFirst();
    // A chosen dashboard can be gone from the caller's sight (made private by an admin).
    const chosenId = rows.find((r) => r.id === choice?.dashboard_id)?.id ?? null;
    return {
      dashboards: rows.map((r) => this.summary(r, defaultId, localeOf(locale))),
      chosenId,
      homeId: chosenId ?? defaultId,
    };
  }

  async get(id: string, locale?: string): Promise<Dashboard> {
    const row = await this.visible(id)
      .leftJoin('users as u', 'u.id', 'dashboards.owner_id')
      .select(['u.last_name', 'u.first_name'])
      .executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
    const components = await this.components(id);
    const open = this.reportOpener(locale);
    const views: DashboardComponent[] = [];
    for (const c of components) views.push((await this.openComponent(c, open)).view);
    return {
      ...this.summary(row, await this.defaultId(), localeOf(locale)),
      components: views,
    };
  }

  async create(input: SaveDashboardInput, locale?: string): Promise<Dashboard> {
    const { tenantId, userId } = this.tenantDb.auth();
    this.assertFolder(input.folder);
    if (input.folder === 'private') await this.assertBelowLimit();
    const measures = await this.check(input, locale);
    const { id } = await this.tenantDb
      .trx()
      .insertInto('dashboards')
      .values({ tenant_id: tenantId, owner_id: userId, ...dashboardColumns(input) })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.saveComponents(id, input, measures, new Set());
    return this.get(id, locale);
  }

  async update(id: string, input: SaveDashboardInput, locale?: string): Promise<Dashboard> {
    const row = await this.editable(id);
    this.assertFolder(input.folder);
    if (input.folder === 'private' && row.folder === 'public') {
      if ((await this.defaultId()) === id) throw new AppError(409, 'DASHBOARD_IS_DEFAULT');
      await this.assertBelowLimit();
    }
    const measures = await this.check(input, locale);
    // A public dashboard made private belongs to the admin who did it.
    const owner = input.folder === 'private' ? { owner_id: this.tenantDb.auth().userId } : {};
    await this.tenantDb
      .trx()
      .updateTable('dashboards')
      .set({ ...dashboardColumns(input), ...owner })
      .where('id', '=', id)
      .execute();
    const existing = new Set((await this.components(id)).map((c) => c.id));
    await this.saveComponents(id, input, measures, existing);
    return this.get(id, locale);
  }

  /** 409 for the tenant's default: another one must be chosen first. */
  async remove(id: string): Promise<void> {
    await this.editable(id);
    if ((await this.defaultId()) === id) throw new AppError(409, 'DASHBOARD_IS_DEFAULT');
    await this.tenantDb.trx().deleteFrom('dashboards').where('id', '=', id).execute();
  }

  async chooseHome(dashboardId: string | null, locale?: string): Promise<DashboardList> {
    const trx = this.tenantDb.trx();
    const { tenantId, userId } = this.tenantDb.auth();
    if (dashboardId === null) {
      await trx.deleteFrom('user_home_settings').where('user_id', '=', userId).execute();
    } else {
      const row = await this.visible(dashboardId).forKeyShare('dashboards').executeTakeFirst();
      if (!row) throw new AppError(404, 'NOT_FOUND');
      await trx
        .insertInto('user_home_settings')
        .values({ tenant_id: tenantId, user_id: userId, dashboard_id: dashboardId })
        .onConflict((oc) =>
          oc.columns(['tenant_id', 'user_id']).doUpdateSet({ dashboard_id: dashboardId }),
        )
        .execute();
    }
    return this.list(locale);
  }

  async setDefault(dashboardId: string, locale?: string): Promise<DashboardList> {
    // FOR SHARE: it is not deleted or made private before this is committed.
    const row = await this.visible(dashboardId).forShare('dashboards').executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
    if (row.folder !== 'public') throw new AppError(409, 'DASHBOARD_DEFAULT_NOT_PUBLIC');
    await this.tenantDb
      .trx()
      .insertInto('tenant_settings')
      .values({ tenant_id: this.tenantDb.auth().tenantId, default_dashboard_id: dashboardId })
      .onConflict((oc) => oc.column('tenant_id').doUpdateSet({ default_dashboard_id: dashboardId }))
      .execute();
    return this.list(locale);
  }

  /**
   * Runs one component as the caller. Access is checked on every call; only the
   * numbers come from the cache.
   */
  async run(
    id: string,
    componentId: string,
    locale: string | undefined,
    refresh: boolean,
  ): Promise<DashboardComponentResult> {
    if (!(await this.visible(id).executeTakeFirst())) throw new AppError(404, 'NOT_FOUND');
    const row = (await this.components(id)).find((c) => c.id === componentId);
    if (!row) throw new AppError(404, 'NOT_FOUND');
    const permissions = await this.cache.permissionStamp();
    const { view, open } = await this.openComponent(row, this.reportOpener(locale));
    if (view.status !== 'ok') throw new AppError(409, REPORT_STATUS_ERRORS[view.status]);

    const { report, scope } = open!;
    const { type, measure } = view;
    const { conditions, ...stored } = report.definition;
    const definition: ReportDefinition = {
      ...stored,
      conditions: conditions.map((c) => ({ ...c, field: c.field! })),
      chart: isDashboardChart(type) ? { type, measure } : null,
    };
    if (type !== 'table') definition.summaries = summariesOf(measure);
    // Text (Encrypted) must not be stored in clear anywhere, the cache included.
    const cacheable =
      type !== 'table' ||
      !definition.columns.some((key) => {
        const { source, apiName } = parseReportFieldKey(key);
        const fields = (source === 'parent' ? scope.parent : scope.main)?.fields ?? [];
        return fields.find((f) => f.apiName === apiName)?.type === 'encrypted_text';
      });

    const key = { type, definition, dates: await loadDateContext(this.tenantDb.trx()) };
    const lang = localeOf(locale);
    if (cacheable && !refresh) {
      const cached = await this.cache.get(componentId, lang, permissions, key);
      if (cached) return cached;
    }
    const ranAt = new Date().toISOString();
    const rows =
      type === 'table' && definition.format === 'tabular' ? DASHBOARD_LIMITS.tableRows : 0;
    const result = await this.reports.runOpened(scope, definition, rows);
    if (cacheable) await this.cache.set(componentId, lang, permissions, key, { ranAt, result });
    return { ranAt, result };
  }

  /** Dashboards that use a report, for the warning before it is deleted. */
  async reportUsage(reportId: string): Promise<ReportDashboardUsage> {
    await this.reports.assertVisible(reportId);
    const { userId } = this.tenantDb.auth();
    const rows = await this.tenantDb
      .trx()
      .selectFrom('dashboards')
      .select(['id', 'name', 'name_en', 'folder', 'owner_id'])
      .where('id', 'in', (eb) =>
        eb
          .selectFrom('dashboard_components')
          .select('dashboard_id')
          .where('report_id', '=', reportId),
      )
      .orderBy('name')
      .orderBy('id')
      .execute();
    return {
      count: rows.length,
      dashboards: rows
        .filter((r) => r.folder === 'public' || r.owner_id === userId)
        .map((r) => ({ id: r.id, name: r.name, nameEn: r.name_en })),
    };
  }

  // --- helpers --------------------------------------------------------------------------

  /** The caller's private dashboards and the public ones (or only `id`). */
  private visible(id?: string) {
    const { userId } = this.tenantDb.auth();
    const query = this.tenantDb
      .trx()
      .selectFrom('dashboards')
      .selectAll('dashboards')
      .where((eb) =>
        eb.or([eb('dashboards.folder', '=', 'public'), eb('dashboards.owner_id', '=', userId)]),
      );
    return id === undefined ? query : query.where('dashboards.id', '=', id);
  }

  private components(dashboardId: string): Promise<ComponentRow[]> {
    return this.tenantDb
      .trx()
      .selectFrom('dashboard_components')
      .selectAll()
      .where('dashboard_id', '=', dashboardId)
      .orderBy('y')
      .orderBy('x')
      .execute();
  }

  /** Opens each report once; null = the caller cannot see it. */
  private reportOpener(locale: string | undefined) {
    const opened = new Map<string, Promise<OpenReport | null>>();
    return (id: string): Promise<OpenReport | null> => {
      const known = opened.get(id);
      if (known) return known;
      const report = this.reports.open(id, locale).catch((error: unknown) => {
        if (error instanceof AppError && error.status === 404) return null;
        throw error;
      });
      opened.set(id, report);
      return report;
    };
  }

  private async openComponent(
    row: ComponentRow,
    openReport: (id: string) => Promise<OpenReport | null>,
  ): Promise<OpenComponent> {
    const open = row.report_id === null ? null : await openReport(row.report_id);
    let status: ReportStatus;
    let measure: string = COUNT_MEASURE;
    if (row.report_id === null) status = 'needs_fix';
    else if (!open) status = 'no_access';
    else {
      status = open.report.status;
      if (row.measure_fn !== 'count') {
        const field = open.scope.main.fields.find((f) => f.id === row.measure_field_id);
        if (!field || !isReportSummaryField(field)) status = 'needs_fix';
        else if (!field.visible) status = status === 'ok' ? 'no_access' : status;
        else measure = reportMeasureKey({ field: field.apiName, fn: row.measure_fn });
      }
      const grouped = open.report.definition.groupings.length > 0;
      if (status === 'ok' && isDashboardChart(row.type) && !grouped) status = 'needs_fix';
    }
    const { id, type, title, title_en: titleEn, x, y, w, h } = row;
    const report = open && {
      id: open.report.id,
      name: open.report.name,
      nameEn: open.report.nameEn,
    };
    return { view: { id, type, title, titleEn, measure, x, y, w, h, status, report }, open };
  }

  /** Checks reports and measures; returns the number field of each component (null = count). */
  private async check(
    input: SaveDashboardInput,
    locale: string | undefined,
  ): Promise<{ fn: 'count' | ReportSummaryFunction; fieldId: string | null }[]> {
    const errors: FieldError[] = [];
    const openReport = this.reportOpener(locale);
    const measures: { fn: 'count' | ReportSummaryFunction; fieldId: string | null }[] = [];
    for (const [i, c] of input.components.entries()) {
      const at = `components.${i}`;
      const count = { fn: 'count' as const, fieldId: null };
      const open = await openReport(c.reportId);
      if (!open) {
        errors.push({ path: `${at}.reportId`, code: 'FIELD_UNKNOWN' });
        continue;
      }
      if (input.folder === 'public' && open.report.folder !== 'public') {
        errors.push({ path: `${at}.reportId`, code: 'DASHBOARD_REPORT_NOT_PUBLIC' });
      }
      const { status, definition } = open.report;
      if (isDashboardChart(c.type) && status === 'ok' && definition.groupings.length === 0) {
        errors.push({ path: `${at}.reportId`, code: 'DASHBOARD_REPORT_NOT_GROUPED' });
      }
      const [wanted] = c.type === 'table' ? [] : summariesOf(c.measure);
      if (!wanted) {
        measures.push(count);
        continue;
      }
      const { source, apiName } = parseReportFieldKey(wanted.field);
      const field = open.scope.main.fields.find(
        (f) => f.visible && f.apiName.toLowerCase() === apiName.toLowerCase(),
      );
      if (source !== 'main' || !field || !isReportSummaryField(field)) {
        errors.push({ path: `${at}.measure`, code: 'FIELD_INVALID' });
      } else measures.push({ fn: wanted.fn, fieldId: field.id });
    }
    if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);
    return measures;
  }

  /** Replaces the components; those the dashboard already had keep their ids. */
  private async saveComponents(
    dashboardId: string,
    input: SaveDashboardInput,
    measures: { fn: 'count' | ReportSummaryFunction; fieldId: string | null }[],
    existing: ReadonlySet<string>,
  ): Promise<void> {
    const trx = this.tenantDb.trx();
    await trx.deleteFrom('dashboard_components').where('dashboard_id', '=', dashboardId).execute();
    for (const [i, c] of input.components.entries()) {
      await trx
        .insertInto('dashboard_components')
        .values({
          ...(c.id !== undefined && existing.has(c.id) ? { id: c.id } : {}),
          tenant_id: this.tenantDb.auth().tenantId,
          dashboard_id: dashboardId,
          report_id: c.reportId,
          type: c.type,
          title: c.title,
          title_en: c.titleEn,
          measure_fn: measures[i]!.fn,
          measure_field_id: measures[i]!.fieldId,
          x: c.x,
          y: c.y,
          w: c.w,
          h: c.h,
        })
        .execute();
    }
  }

  private async defaultId(): Promise<string | null> {
    const row = await this.tenantDb
      .trx()
      .selectFrom('tenant_settings')
      .select('default_dashboard_id')
      .executeTakeFirst();
    return row?.default_dashboard_id ?? null;
  }

  /** Locks the dashboard; 404 / 403 when the caller may not change it. */
  private async editable(id: string): Promise<DashboardRow> {
    const row = await this.visible(id).forUpdate('dashboards').executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
    this.assertFolder(row.folder);
    return row;
  }

  private assertFolder(folder: 'private' | 'public'): void {
    if (folder === 'public' && !this.tenantDb.auth().isAdmin) {
      throw new AppError(403, 'AUTH_FORBIDDEN');
    }
  }

  private async assertBelowLimit(): Promise<void> {
    const max = DASHBOARD_LIMITS.maxPerUser;
    const { n } = await this.tenantDb
      .trx()
      .selectFrom('dashboards')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('owner_id', '=', this.tenantDb.auth().userId)
      .where('folder', '=', 'private')
      .executeTakeFirstOrThrow();
    if (Number(n) >= max) throw new AppError(409, 'DASHBOARD_LIMIT', { max });
  }

  private summary(
    row: DashboardRow & { last_name: string | null; first_name: string | null },
    defaultId: string | null,
    locale: RecordLocale,
  ): DashboardSummary {
    const { isAdmin, userId } = this.tenantDb.auth();
    return {
      id: row.id,
      name: row.name,
      nameEn: row.name_en,
      description: row.description,
      folder: row.folder,
      ownerName:
        row.last_name === null
          ? null
          : formatUserName({ lastName: row.last_name, firstName: row.first_name }, locale),
      updatedAt: row.updated_at.toISOString(),
      editable: row.folder === 'public' ? isAdmin : row.owner_id === userId,
      isDefault: row.id === defaultId,
    };
  }
}

const dashboardColumns = (input: SaveDashboardInput) => ({
  name: input.name,
  name_en: input.nameEn,
  description: input.description,
  folder: input.folder,
});

/** "sum:Amount" as the summaries of a report; "count" needs none. */
function summariesOf(measure: string): ReportDefinition['summaries'] {
  if (measure === COUNT_MEASURE) return [];
  const at = measure.indexOf(':');
  return [{ fn: measure.slice(0, at) as ReportSummaryFunction, field: measure.slice(at + 1) }];
}
