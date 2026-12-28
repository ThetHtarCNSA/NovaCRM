import { Injectable } from '@nestjs/common';
import {
  canBeListColumn,
  defaultKanbanFields,
  type FieldTypeKey,
  formatFieldValue,
  isKanbanGroupField,
  isKanbanSumField,
  isNumericReturnType,
  isBuiltInListView,
  KANBAN_BLANK,
  type KanbanColumn,
  type KanbanResponse,
  LIST_VIEW_LIMITS,
  type ListView,
  pickListColumns,
  type RecordDetail,
  tenantToday,
  type FormulaReturnType,
} from '@novacrm/shared';
import { type RawBuilder, sql } from 'kysely';
import { AppError, type FieldError } from '../../common/app-error';
import { type CsvCell, type CsvCellKind, csvFile } from '../../common/csv';
import { PermissionService } from '../permissions/permission.service';
import { loadListViews, resolveListView } from './list-view-store';
import type { RecordField } from './record-fields';
import { encodeCursor, textExpr } from './record-query';
import { type ObjectScope, type RecordRow, RecordsService } from './records.service';

/** Rows turned into cells at once (lookup names and formulas are read per batch). */
const EXPORT_BATCH = 500;

const NUMERIC_TYPES: readonly FieldTypeKey[] = ['number', 'currency', 'percent'];

/**
 * Other shapes of a list (RecordsService.prepareList(): the same list view,
 * search, filters and permissions): the Kanban board and the CSV export.
 */
@Injectable()
export class RecordBoardsService {
  constructor(
    private readonly records: RecordsService,
    private readonly permissions: PermissionService,
  ) {}

  /**
   * One column per picklist value of `groupBy`, with the count and sum of all
   * its records and the first cards. With `column`: more cards of only that
   * column (`cursor`).
   */
  async kanban(objectApiName: string, query: Record<string, unknown>): Promise<KanbanResponse> {
    const scope = await this.records.openScope(objectApiName, false, text(query.locale));
    const view = await this.view(scope, query);
    const { group, sum } = kanbanFields(scope, query, view);

    const column = text(query.column);
    const cursor = column === undefined ? undefined : query.cursor;
    const value = sql<string>`coalesce(${textExpr(group)}, ${KANBAN_BLANK})`;
    const { base, sort, after } = await this.records.prepareList(
      scope,
      { ...query, cursor },
      column === undefined ? [] : [sql<boolean>`${value} = ${column}`],
    );

    const amount = sum
      ? sql<string | null>`sum((${textExpr(sum)})::numeric)::text`
      : sql<string | null>`null`;
    const totals = await base
      .select([value.as('value'), (eb) => eb.fn.countAll<string>().as('n'), amount.as('total')])
      .groupBy(sql`1`)
      .execute();

    // The first cards of every column in one query.
    const size = LIST_VIEW_LIMITS.kanbanPageSize;
    const direction: RawBuilder<unknown> = sort.dir === 'asc' ? sql`asc` : sql`desc`;
    const ranked = (after ? base.where(after) : base).selectAll('r').select([
      value.as('kanban_value'),
      sql<string | null>`(${sort.expr})::text`.as('sort_value'),
      sql<string>`row_number() over (
          partition by ${value} order by ${sort.expr} ${direction} nulls last, r.id ${direction}
        )`.as('position'),
    ]);
    const rows = await scope.trx
      .selectFrom(ranked.as('c'))
      .selectAll()
      .where('position', '<=', String(size + 1))
      .orderBy('position')
      .execute();
    const shown = rows.filter((r) => Number(r.position) <= size);
    const details = await this.records.details(scope, shown as unknown as RecordRow[]);
    const cards = new Map(details.map((d): [string, RecordDetail] => [d.id, d]));

    const values = [...group.picklistValues.map((v) => v.apiName)];
    // Values outside the list (unrestricted picklists), then the blank column.
    for (const t of totals) {
      if (t.value !== KANBAN_BLANK && !values.includes(t.value)) values.push(t.value);
    }
    values.push(KANBAN_BLANK);

    const columns = values.flatMap((v): KanbanColumn[] => {
      const total = totals.find((t) => t.value === v);
      const picklist = group.picklistValues.find((p) => p.apiName === v);
      const always = picklist ? picklist.isActive : v === KANBAN_BLANK && !group.required;
      if (column === undefined ? !total && !always : v !== column) return [];
      const ids = rows.filter((r) => r.kanban_value === v);
      const last = ids[size - 1];
      const amountOf = sum ? (total?.total ?? '0') : null;
      return [
        {
          value: v,
          labelJa: picklist?.labelJa ?? v,
          labelEn: picklist?.labelEn ?? v,
          isActive: v === KANBAN_BLANK || picklist?.isActive === true,
          count: Number(total?.n ?? 0),
          sum: amountOf,
          sumDisplay: sum && formatFieldValue(sum, amountOf, { locale: scope.locale }),
          records: ids.slice(0, size).flatMap((r) => cards.get(r.id) ?? []),
          nextCursor:
            ids.length > size && last ? encodeCursor(sort, last.sort_value, last.id) : null,
        },
      ];
    });
    return {
      groupBy: group.apiName,
      sumField: sum?.apiName ?? null,
      totalCount: totals.reduce((n, t) => n + Number(t.n), 0),
      columns,
    };
  }

  /**
   * Every record of the list (all pages) with the view's columns, in its
   * order. 403 without 「データのエクスポート」; 422 above the row limit
   * (never a part of the records without saying so).
   */
  async exportCsv(
    objectApiName: string,
    query: Record<string, unknown>,
  ): Promise<{ fileName: string; content: string }> {
    const scope = await this.records.openScope(objectApiName, false, text(query.locale));
    if (!(await this.permissions.canExportData({ trx: scope.trx, auth: scope.auth }))) {
      throw new AppError(403, 'AUTH_FORBIDDEN');
    }
    const view = await this.view(scope, query);
    const { base, sort } = await this.records.prepareList(scope, { ...query, cursor: undefined });

    const max = LIST_VIEW_LIMITS.exportMaxRows;
    const count = await base
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();
    if (Number(count.n) > max) {
      throw new AppError(422, 'EXPORT_TOO_MANY_ROWS', { max, count: Number(count.n) });
    }
    const ids = await base
      .select('r.id')
      .orderBy(sort.expr, (ob) => (sort.dir === 'asc' ? ob.asc() : ob.desc()).nullsLast())
      .orderBy('r.id', sort.dir)
      .limit(max)
      .execute();

    const visible = scope.fields.filter((f) => f.visible);
    const names = view && view.columns.length > 0 ? view.columns : pickListColumns(visible);
    const columns = names.flatMap(
      (n) => visible.find((f) => f.apiName === n && canBeListColumn(f.type)) ?? [],
    );
    // Only the exported fields are read and computed.
    const narrow: ObjectScope = { ...scope, fields: columns };
    const lines: CsvCell[][] = [];
    for (let i = 0; i < ids.length; i += EXPORT_BATCH) {
      const batch = ids.slice(i, i + EXPORT_BATCH).map((r) => r.id);
      const rows = await scope.trx
        .selectFrom('records')
        .selectAll()
        .where('id', 'in', batch)
        .execute();
      const byId = new Map(rows.map((r) => [r.id, r]));
      const ordered = batch.flatMap((id) => byId.get(id) ?? []);
      for (const record of await this.records.details(narrow, ordered)) {
        lines.push(columns.map((f) => cellOf(f, record)));
      }
    }

    const { object, locale } = scope;
    const header = columns.map((f) => (locale === 'en' ? f.labelEn : f.labelJa));
    const plural = locale === 'en' ? object.plural_en : object.plural_ja;
    const name = view ? `${plural}_${view.name}` : plural;
    const date = tenantToday().replaceAll('-', '');
    return { fileName: `${safeFileName(name)}_${date}.csv`, content: csvFile(header, lines) };
  }

  /** The stored view of `view=`; null for the built-in ones (prepareList() checks the rest). */
  private async view(scope: ObjectScope, query: Record<string, unknown>): Promise<ListView | null> {
    const key = text(query.view);
    if (key === undefined || isBuiltInListView(key) || !/^[0-9a-f-]{36}$/i.test(key)) return null;
    const [stored] = await loadListViews(scope, key);
    return stored ? (await resolveListView(scope, stored)).view : null;
  }
}

/** The board's fields: the query's, else the view's, else the defaults. */
function kanbanFields(
  scope: ObjectScope,
  query: Record<string, unknown>,
  view: ListView | null,
): { group: RecordField; sum: RecordField | null } {
  const visible = scope.fields.filter((f) => f.visible);
  const defaults = defaultKanbanFields(visible);
  const errors: FieldError[] = [];
  const choose = (
    key: 'groupBy' | 'sumField',
    accepts: (field: RecordField) => boolean,
  ): RecordField | null => {
    const wanted = text(query[key]) || view?.kanban[key] || defaults[key];
    const field = visible.find((f) => f.apiName === wanted && accepts(f)) ?? null;
    if (!field && (text(query[key]) || key === 'groupBy')) {
      errors.push({ path: key, code: 'FIELD_INVALID' });
    }
    return field;
  };
  const group = choose('groupBy', isKanbanGroupField);
  const sum = choose('sumField', isKanbanSumField);
  if (!group || errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);
  return { group, sum };
}

/** Numbers as plain decimals (Excel can calculate with them), other values as shown. */
function cellOf(field: RecordField, record: RecordDetail): CsvCell {
  const cell = record.fields[field.apiName];
  if (!cell) return { kind: 'text', value: null };
  const kind = kindOf(field);
  if (kind === 'number' && typeof cell.value === 'string') return { kind, value: cell.value };
  return { kind: kind === 'phone' ? kind : 'text', value: cell.display };
}

/** Roll-ups and formulas are numbers when their result is: the system computes them. */
function kindOf(field: RecordField): CsvCellKind {
  if (field.type === 'phone') return 'phone';
  if (NUMERIC_TYPES.includes(field.type)) return 'number';
  if (field.type === 'roll_up_summary') {
    return NUMERIC_TYPES.includes(field.rollUpResultType as FieldTypeKey) ? 'number' : 'text';
  }
  const returnType = field.config.return_type as FormulaReturnType;
  return field.type === 'formula' && isNumericReturnType(returnType) ? 'number' : 'text';
}

const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').slice(0, 120);

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
