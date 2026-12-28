import { Injectable } from '@nestjs/common';
import {
  type FieldReportUsage,
  formatUserName,
  isReportSummaryField,
  LIST_VIEW_LIMITS,
  type RecordFieldValue,
  type RecordLocale,
  type Report,
  type ReportDefinition,
  REPORT_LIMITS,
  type ReportObject,
  type ReportResult,
  type ReportStatus,
  type ReportSummary,
  type ReportType,
  type SaveReportInput,
  tenantToday,
} from '@novacrm/shared';
import { sql } from 'kysely';
import { AppError } from '../../common/app-error';
import { type CsvCell, csvFile } from '../../common/csv';
import { TenantDbService } from '../../database/tenant-db.service';
import { findField, findObject, findObjectById, type ObjectRow } from '../metadata/metadata-rows';
import { PermissionService } from '../permissions/permission.service';
import { cellOf, safeFileName } from '../records/record-csv';
import { RecordsService } from '../records/records.service';
import { loadDateContext } from '../tenants/date-context';
import { checkReport, type CheckedReport, type ReportScope } from './report-definition';
import { type DetailRow, runRows, runTotals, withTimeLimit } from './report-query';
import {
  describeStored,
  loadParts,
  reportRow,
  type ReportsRow,
  saveParts,
  visibleReports,
} from './report-store';

/**
 * Reports (milestone 6-F). A report never gives access: its objects must
 * allow reports and be readable (else 404), its fields must be visible, and
 * the records are read under RLS like every list.
 *
 * Everybody makes private reports; only admins save, change and delete in the
 * public folder. A colleague's private report is unknown (404), to admins too.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly records: RecordsService,
    private readonly permissions: PermissionService,
  ) {}

  /** Objects the caller can report on, alone and with each parent. */
  async types(): Promise<ReportType[]> {
    const objects = await this.reportableObjects();
    const types: ReportType[] = [];
    for (const object of objects.values()) {
      types.push({ object: toObject(object), relationship: null, parent: null });
    }
    if (objects.size === 0) return types;
    const relationships = await this.tenantDb
      .trx()
      .selectFrom('field_definitions')
      .select(['id', 'object_id', 'api_name', 'label_ja', 'label_en'])
      .select(sql<string>`config ->> 'related_object_id'`.as('parent_id'))
      .where('type', 'in', ['lookup', 'master_detail'])
      .where('object_id', 'in', [...objects.keys()])
      .orderBy('object_id')
      .orderBy('sort_order')
      .orderBy('api_name')
      .execute();
    for (const [objectId, object] of objects) {
      const own = relationships.filter((r) => r.object_id === objectId && objects.has(r.parent_id));
      if (own.length === 0) continue;
      const access = await this.permissions.fieldAccess(objectId);
      for (const r of own) {
        if (!access.get(r.id)?.visible) continue;
        types.push({
          object: toObject(object),
          relationship: { apiName: r.api_name, labelJa: r.label_ja, labelEn: r.label_en },
          parent: toObject(objects.get(r.parent_id)!),
        });
      }
    }
    return types;
  }

  async list(locale: RecordLocale): Promise<ReportSummary[]> {
    const objects = await this.reportableObjects();
    const rows = await visibleReports(this.tenantDb.trx(), this.tenantDb.auth())
      .leftJoin('users as u', 'u.id', 'reports.owner_id')
      .leftJoin('field_definitions as f', 'f.id', 'reports.relationship_field_id')
      .select(['u.last_name', 'u.first_name'])
      .select(sql<string | null>`f.config ->> 'related_object_id'`.as('parent_id'))
      .orderBy('reports.name')
      .orderBy('reports.id')
      .execute();
    return rows.flatMap((row) => {
      const object = objects.get(row.object_id);
      const parent = row.parent_id === null ? null : objects.get(row.parent_id);
      if (!object || parent === undefined) return [];
      const ownerName =
        row.last_name === null
          ? null
          : formatUserName({ lastName: row.last_name, firstName: row.first_name }, locale);
      return [this.summary(row, object, parent, ownerName)];
    });
  }

  async get(id: string, locale?: string): Promise<Report> {
    const { report } = await this.open(id, locale);
    return report;
  }

  async create(input: SaveReportInput, locale?: string): Promise<Report> {
    const trx = this.tenantDb.trx();
    const { tenantId, userId } = this.tenantDb.auth();
    this.assertFolder(input.folder);
    if (input.folder === 'private') await this.assertBelowLimit();
    const checked = await this.check(input, locale, true);
    const { id } = await trx
      .insertInto('reports')
      .values({ tenant_id: tenantId, owner_id: userId, ...reportRow(input, checked) })
      .returning('id')
      .executeTakeFirstOrThrow();
    await saveParts(trx, tenantId, id, checked);
    return this.get(id, locale);
  }

  async update(id: string, input: SaveReportInput, locale?: string): Promise<Report> {
    const trx = this.tenantDb.trx();
    const { tenantId, userId } = this.tenantDb.auth();
    const row = await this.editable(id);
    this.assertFolder(input.folder);
    const checked = await this.check(input, locale, true);
    // A public report made private belongs to the admin who did it.
    const owner = input.folder === 'private' ? { owner_id: userId } : {};
    if (input.folder === 'private' && row.folder === 'public') await this.assertBelowLimit();
    await trx
      .updateTable('reports')
      .set({ ...reportRow(input, checked), ...owner })
      .where('id', '=', id)
      .execute();
    await saveParts(trx, tenantId, id, checked);
    return this.get(id, locale);
  }

  async remove(id: string): Promise<void> {
    await this.editable(id);
    await this.tenantDb.trx().deleteFrom('reports').where('id', '=', id).execute();
  }

  /** The builder's preview: a report that is not saved. */
  async runDefinition(definition: ReportDefinition, locale?: string): Promise<ReportResult> {
    return this.run(await this.check(definition, locale));
  }

  async runSaved(id: string, locale?: string): Promise<ReportResult> {
    return this.run(await this.checkSaved(id, locale));
  }

  /**
   * Every detail row (the groups first, in order). 403 without
   * 「データのエクスポート」; 422 above the row limit, never a part of the rows.
   */
  async exportCsv(id: string, locale?: string): Promise<{ fileName: string; content: string }> {
    if (!(await this.permissions.canExportData())) throw new AppError(403, 'AUTH_FORBIDDEN');
    const checked = await this.checkSaved(id, locale);
    const { main } = checked.scope;
    const row = await visibleReports(main.trx, main.auth, id).executeTakeFirstOrThrow();
    return withTimeLimit(main, async () => {
      const max = LIST_VIEW_LIMITS.exportMaxRows;
      const totals = await runTotals(checked);
      if (totals.rowCount > max) {
        throw new AppError(422, 'EXPORT_TOO_MANY_ROWS', { max, count: totals.rowCount });
      }
      const rows = await runRows(this.records, checked, totals.order, max);
      const labels = groupLabelMaps(totals.groups);
      const label = (f: { labelJa: string; labelEn: string }) =>
        main.locale === 'en' ? f.labelEn : f.labelJa;
      const { columns, groupings } = checked;
      const extra = groupings.flatMap((g, i) =>
        g.dateUnit === null && columns.some((c) => c.key === g.key) ? [] : [{ g, i }],
      );
      const header = [
        ...extra.map(({ g }) => label(g.field)),
        ...columns.map((c) => label(c.field)),
      ];
      const lines = rows.map((r): CsvCell[] => [
        ...extra.map(({ i }): CsvCell => {
          const value = r.group[i] ?? null;
          return { kind: 'text', value: value === null ? null : (labels[i]!.get(value) ?? null) };
        }),
        ...columns.map((c): CsvCell => {
          const record = c.source === 'parent' ? r.parent : r.main;
          return record ? cellOf(c.field, record) : { kind: 'text', value: null };
        }),
      ]);
      const name = main.locale === 'en' ? (row.name_en ?? row.name) : row.name;
      const date = tenantToday().replaceAll('-', '');
      return { fileName: `${safeFileName(name)}_${date}.csv`, content: csvFile(header, lines) };
    });
  }

  /** Reports (of any user) that use a field: shown before an admin deletes it. */
  async fieldUsage(
    objectApiName: string,
    fieldApiName: string,
    locale: RecordLocale,
  ): Promise<FieldReportUsage[]> {
    this.permissions.assertCanCustomize();
    const trx = this.tenantDb.trx();
    const object = await findObject(trx, objectApiName);
    const field = await findField(trx, object.id, fieldApiName);
    const breaks = sql<boolean>`(
      r.relationship_field_id = ${field.id}
      or exists (select 1 from report_filters x where x.report_id = r.id and x.field_id = ${field.id})
      or exists (select 1 from report_groupings x where x.report_id = r.id and x.field_id = ${field.id})
    )`;
    const uses = sql<boolean>`(
      ${field.id} in (r.sort_field_id, r.chart_field_id)
      or exists (select 1 from report_columns x where x.report_id = r.id and x.field_id = ${field.id})
      or exists (select 1 from report_summaries x where x.report_id = r.id and x.field_id = ${field.id})
    )`;
    const rows = await trx
      .selectFrom('reports as r')
      .leftJoin('users as u', 'u.id', 'r.owner_id')
      .select(['r.id', 'r.name', 'r.folder', 'u.last_name', 'u.first_name'])
      .select(sql<boolean>`coalesce(${breaks}, false)`.as('breaks'))
      .where(sql<boolean>`(coalesce(${breaks}, false) or ${uses})`)
      .orderBy('r.name')
      .orderBy('r.id')
      .execute();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      folder: r.folder,
      ownerName:
        r.last_name === null
          ? null
          : formatUserName({ lastName: r.last_name, firstName: r.first_name }, locale),
      breaks: r.breaks,
    }));
  }

  /**
   * A report from open() with some settings of a dashboard component; `rows` =
   * most detail rows (0 = only the totals and groups).
   */
  async runOpened(
    scope: ReportScope,
    definition: ReportDefinition,
    rows: number,
  ): Promise<ReportResult> {
    const dates = await loadDateContext(scope.main.trx);
    return this.run(await checkReport(scope, definition, dates), rows);
  }

  /** 404 unless the caller may see the report. */
  async assertVisible(id: string): Promise<void> {
    const row = await visibleReports(
      this.tenantDb.trx(),
      this.tenantDb.auth(),
      id,
    ).executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
  }

  // --- helpers --------------------------------------------------------------------------

  private run(
    report: CheckedReport,
    limit: number = REPORT_LIMITS.detailRows,
  ): Promise<ReportResult> {
    const { main, parent } = report.scope;
    return withTimeLimit(main, async () => {
      const { rowCount, totals, groups, order } = await runTotals(report);
      const rows = limit > 0 ? await runRows(this.records, report, order, limit) : [];
      return {
        object: toObject(main.object),
        parent: parent && toObject(parent.object),
        columns: report.columns.map(({ key, field }) => ({
          key,
          labelJa: field.labelJa,
          labelEn: field.labelEn,
          type: field.type,
          numeric: isReportSummaryField(field),
        })),
        groupings: report.groupings.map(({ key, field, dateUnit }) => ({
          key,
          labelJa: field.labelJa,
          labelEn: field.labelEn,
          dateUnit,
        })),
        summaries: report.summaries.map(({ key, fn, target }) => ({
          key,
          fn,
          labelJa: target.field.labelJa,
          labelEn: target.field.labelEn,
        })),
        rows: rows.map((r) => ({
          id: r.id,
          parentId: r.parentId,
          group: r.group,
          cells: cellsOf(report, r),
        })),
        rowCount,
        truncated: rowCount > rows.length,
        groups,
        totals,
        chart: report.chart,
      };
    });
  }

  private async check(
    definition: ReportDefinition,
    locale: string | undefined,
    write = false,
  ): Promise<CheckedReport> {
    const main = await this.records.openScope(definition.objectApiName, write, locale);
    if (!main.object.allow_reports) throw new AppError(404, 'NOT_FOUND');
    let scope: ReportScope = { main, relationship: null, parent: null };
    if (definition.relationship !== null) {
      const name = definition.relationship.toLowerCase();
      const field = main.fields.find((f) => f.visible && f.apiName.toLowerCase() === name);
      const parent = field?.relatedObjectId
        ? await findObjectById(main.trx, field.relatedObjectId)
        : null;
      if (!field || !parent?.allow_reports || !(await this.records.isReadable(parent))) {
        throw new AppError(400, 'VALIDATION_FAILED', {}, [
          { path: 'relationship', code: 'FIELD_UNKNOWN' },
        ]);
      }
      const opened = await this.records.openScope(parent.api_name, write, locale);
      scope = { main, relationship: field, parent: opened };
    }
    return checkReport(scope, definition, await loadDateContext(main.trx));
  }

  private async checkSaved(id: string, locale: string | undefined): Promise<CheckedReport> {
    const { report, scope } = await this.open(id, locale);
    if (report.status !== 'ok') throw new AppError(409, REPORT_STATUS_ERRORS[report.status]);
    const { conditions, ...definition } = report.definition;
    return checkReport(
      scope,
      { ...definition, conditions: conditions.map((c) => ({ ...c, field: c.field! })) },
      await loadDateContext(scope.main.trx),
    );
  }

  /** A stored report the caller may open: 404 when unknown or an object is not available. */
  async open(
    id: string,
    locale: string | undefined,
  ): Promise<{ report: Report; scope: ReportScope }> {
    const trx = this.tenantDb.trx();
    const row = await visibleReports(trx, this.tenantDb.auth(), id).executeTakeFirst();
    const objects = await this.reportableObjects();
    const object = row && objects.get(row.object_id);
    if (!row || !object) throw new AppError(404, 'NOT_FOUND');
    const main = await this.records.readScope(object, locale);
    const relationship = main.fields.find((f) => f.id === row.relationship_field_id) ?? null;
    let parentObject: ObjectRow | null = null;
    if (relationship) {
      parentObject = objects.get(relationship.relatedObjectId ?? '') ?? null;
      if (!parentObject) throw new AppError(404, 'NOT_FOUND');
    }
    const parent = parentObject && (await this.records.readScope(parentObject, locale));
    const scope = { main, relationship, parent };
    const described = await describeStored(scope, await loadParts(trx, row));
    const owner = row.owner_id
      ? await trx
          .selectFrom('users')
          .select(['last_name', 'first_name'])
          .where('id', '=', row.owner_id)
          .executeTakeFirst()
      : undefined;
    const ownerName = owner
      ? formatUserName({ lastName: owner.last_name, firstName: owner.first_name }, main.locale)
      : null;
    return {
      report: { ...this.summary(row, object, parentObject, ownerName), ...described },
      scope,
    };
  }

  /** Locks the report (its parts are replaced); 404 / 403 when the caller may not change it. */
  private async editable(id: string): Promise<ReportsRow> {
    const auth = this.tenantDb.auth();
    const row = await visibleReports(this.tenantDb.trx(), auth, id).forUpdate().executeTakeFirst();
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
    const max = REPORT_LIMITS.maxPerUser;
    const { n } = await this.tenantDb
      .trx()
      .selectFrom('reports')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('owner_id', '=', this.tenantDb.auth().userId)
      .where('folder', '=', 'private')
      .executeTakeFirstOrThrow();
    if (Number(n) >= max) throw new AppError(409, 'REPORT_LIMIT', { max });
  }

  /** Objects with Allow Reports the caller can read, by id: standard ones first. */
  private async reportableObjects(): Promise<Map<string, ObjectRow>> {
    const rows = await this.tenantDb
      .trx()
      .selectFrom('object_definitions')
      .selectAll()
      .where('allow_reports', '=', true)
      .orderBy('is_custom')
      .orderBy('created_at')
      .orderBy('api_name')
      .execute();
    const found = new Map<string, ObjectRow>();
    for (const row of rows) if (await this.records.isReadable(row)) found.set(row.id, row);
    return found;
  }

  private summary(
    row: ReportsRow,
    object: ObjectRow,
    parent: ObjectRow | null,
    ownerName: string | null,
  ): ReportSummary {
    const { isAdmin, userId } = this.tenantDb.auth();
    return {
      id: row.id,
      name: row.name,
      nameEn: row.name_en,
      description: row.description,
      folder: row.folder,
      format: row.format,
      object: toObject(object),
      parent: parent && toObject(parent),
      join: row.join_type,
      ownerName,
      updatedAt: row.updated_at.toISOString(),
      editable: row.folder === 'public' ? isAdmin : row.owner_id === userId,
    };
  }
}

export const REPORT_STATUS_ERRORS = {
  needs_fix: 'REPORT_NEEDS_FIX',
  no_access: 'REPORT_NO_ACCESS',
} as const satisfies Record<Exclude<ReportStatus, 'ok'>, string>;

const toObject = (o: ObjectRow): ReportObject => ({
  apiName: o.api_name,
  labelJa: o.label_ja,
  labelEn: o.label_en,
});

const BLANK_CELL: RecordFieldValue = { value: null, display: null };

function cellsOf(report: CheckedReport, row: DetailRow): Record<string, RecordFieldValue> {
  return Object.fromEntries(
    report.columns.map(({ key, source, field }) => {
      const record = source === 'parent' ? row.parent : row.main;
      return [key, record?.fields[field.apiName] ?? BLANK_CELL];
    }),
  );
}

/** Labels of the group values, by level. */
function groupLabelMaps(groups: ReportResult['groups']): Map<string, string | null>[] {
  const maps = [new Map<string, string | null>(), new Map<string, string | null>()];
  const add = (level: number, list: ReportResult['groups']) => {
    for (const g of list) {
      if (g.value !== null) maps[level]!.set(g.value, g.label);
      add(level + 1, g.groups);
    }
  };
  add(0, groups);
  return maps;
}
