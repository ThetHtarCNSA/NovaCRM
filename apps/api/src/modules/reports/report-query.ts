import {
  formatFieldValue,
  normalizeDecimal,
  periodLabel,
  REPORT_LIMITS,
  type RecordDetail,
  type RecordFieldValue,
  type ReportGroup,
  type ReportTotals,
  tenantTimeZone,
  userRefDisplay,
} from '@novacrm/shared';
import { type RawBuilder, sql } from 'kysely';
import { AppError } from '../../common/app-error';
import { textExpr, typedExpr } from '../records/record-query';
import type { ObjectScope, RecordRow, RecordsService } from '../records/records.service';
import { loadUserRefs } from '../records/user-refs';
import { aliasOf, type CheckedReport, scopeOf } from './report-definition';

/*
 * A checked report as SQL. Groups and summaries are aggregated by PostgreSQL
 * over every row (GROUPING SETS: each subtotal and the grand total come from
 * the rows, so an average is never an average of averages); only the detail
 * rows are limited. Everything runs in the request's transaction (RLS).
 */

const QUERY_CANCELED = '57014';
/** Records turned into cells at once. */
const BATCH = 1_000;

/** Runs `work` with the report time limit (SET LOCAL): 422 REPORT_TIMEOUT. */
export async function withTimeLimit<T>(scope: ObjectScope, work: () => Promise<T>): Promise<T> {
  await sql`
    select set_config('statement_timeout', ${String(REPORT_LIMITS.timeoutMs)}, true)
  `.execute(scope.trx);
  try {
    return await work();
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === QUERY_CANCELED) {
      throw new AppError(422, 'REPORT_TIMEOUT');
    }
    throw error;
  }
}

/** One row per detail row of the report: record ids, group keys g0 / g1 and the `extra` columns. */
function rowsSql(report: CheckedReport, extra: RawBuilder<unknown>[]): RawBuilder<unknown> {
  const { main, parent, relationship } = report.scope;
  const mainId = sql`${main.object.id}::uuid`;
  const selected = [
    sql`r.id as rid`,
    parent ? sql`p.id as pid` : sql`null::uuid as pid`,
    ...[0, 1].map((i) => {
      const grouping = report.groupings[i];
      return sql`${grouping ? groupKey(report, grouping) : sql`null::text`} as ${sql.ref(`g${i}`)}`;
    }),
    ...extra,
  ];

  let from = sql`records r`;
  let where = sql`r.object_id = ${mainId} and not r.is_deleted`;
  if (parent && relationship) {
    const parentId = sql`(r.data ->> ${relationship.apiName})::uuid`;
    const isParent = sql`p.object_id = ${parent.object.id}::uuid and not p.is_deleted`;
    if (report.join === 'left') {
      from = sql`records p left join records r on ${where} and ${parentId} = p.id`;
      where = isParent;
    } else {
      from = sql`records r join records p on p.id = ${parentId} and ${isParent}`;
    }
    if (report.usesChildCount) {
      from = sql`${from} left join (
        select (c.data ->> ${relationship.apiName})::uuid as parent_id, count(*) as n
        from records c where c.object_id = ${mainId} and not c.is_deleted group by 1
      ) cc on cc.parent_id = p.id`;
    }
  }
  return sql`
    select ${sql.join(selected)} from ${from}
    where ${where} ${report.where ? sql`and ${report.where}` : sql``}
  `;
}

/** The group of a row as text; null = blank. Dates: the first day of the period. */
function groupKey(
  report: CheckedReport,
  grouping: CheckedReport['groupings'][number],
): RawBuilder<unknown> {
  const { field, dateUnit } = grouping;
  const row = aliasOf(grouping);
  const text = textExpr(field, row);
  if (field.type === 'checkbox') {
    // Unchecked, unless there is no record at all (a parent without children).
    return sql`case when ${sql.ref(`${row}.id`)} is not null
      then coalesce((${text})::boolean, false)::text end`;
  }
  if (!dateUnit) return sql`nullif(${text}, '')`;
  const day =
    field.type === 'datetime'
      ? sql`(${typedExpr(field, row).expr} at time zone ${tenantTimeZone()})::date`
      : sql`(${text})::date`;
  if (dateUnit === 'day') return sql`(${day})::text`;
  if (dateUnit === 'month') return sql`date_trunc('month', ${day}::timestamp)::date::text`;
  // Moved so that the fiscal year starts in January, and back.
  const shift = sql`make_interval(months => ${report.dates.fiscalYearStartMonth - 1}::int)`;
  const unit = dateUnit === 'quarter' ? sql`'quarter'` : sql`'year'`;
  return sql`(date_trunc(${unit}, ${day}::timestamp - ${shift}) + ${shift})::date::text`;
}

type AggregateRow = Record<string, string | null> & {
  g0: string | null;
  g1: string | null;
  /** 0 = grand total, 1 and 2 = groups of that level. */
  level: number;
  rows: string;
  children: string;
  parents: string;
};

export interface ReportTotalsResult {
  rowCount: number;
  totals: ReportTotals;
  groups: ReportGroup[];
  /** Group values of each level in display order (blank left out: always last). */
  order: string[][];
}

/** Groups, subtotals and the grand total. 422 above REPORT_LIMITS.maxGroups. */
export async function runTotals(report: CheckedReport): Promise<ReportTotalsResult> {
  const { main, parent } = report.scope;
  const fields = [...new Map(report.summaries.map((s) => [s.target.key, s.target])).values()];
  const valueOf = (key: string) => sql.ref(`v${fields.findIndex((f) => f.key === key)}`);
  const base = rowsSql(
    report,
    fields.map((f, i) => sql`${typedExpr(f.field, aliasOf(f)).expr} as ${sql.ref(`v${i}`)}`),
  );
  const aggregates = report.summaries.map(({ target, fn }, i) => {
    const v = valueOf(target.key);
    const value = {
      sum: sql`coalesce(sum(${v}), 0)`,
      avg: sql`round(avg(${v}), ${averagePlaces(target.field)}::int)`,
      min: sql`min(${v})`,
      max: sql`max(${v})`,
    }[fn];
    return sql`${value}::text as ${sql.ref(`s${i}`)}`;
  });
  const depth = report.groupings.length;
  const sets = [sql`()`, sql`(g0)`, sql`(g0, g1)`].slice(0, depth + 1);
  const keys = [0, 1].map((i) => (i < depth ? sql.ref(`g${i}`) : sql`null::text`));
  const level = [sql`0`, sql`1 - grouping(g0)`, sql`2 - grouping(g0) - grouping(g1)`][depth]!;
  const max = REPORT_LIMITS.maxGroups;
  const { rows } = await sql<AggregateRow>`
    select ${keys[0]} as g0, ${keys[1]} as g1, ${level} as level, count(*) as rows, count(rid) as children,
      ${parent ? sql`count(distinct pid)` : sql`0`} as parents
      ${aggregates.length > 0 ? sql`, ${sql.join(aggregates)}` : sql``}
    from (${base}) b
    group by grouping sets (${sql.join(sets)})
    limit ${2 * max + 3}
  `.execute(main.trx);

  const levels = rows.map((r) => ({
    ...r,
    level: Number(r.level),
    values: report.summaries.map((_, i) => r[`s${i}`] ?? null),
  }));
  const grand = levels.find((r) => r.level === 0)!;
  const first = levels.filter((r) => r.level === 1);
  const second = levels.filter((r) => r.level === 2);
  // There are at most as many groups of the first level as of the second.
  if (first.length > max || second.length > max) {
    throw new AppError(422, 'REPORT_TOO_MANY_GROUPS', { max });
  }

  const labels = [
    await groupLabels(
      report,
      0,
      first.map((r) => r.g0),
    ),
    await groupLabels(
      report,
      1,
      second.map((r) => r.g1),
    ),
  ];
  const totalsOf = (r: (typeof levels)[number]): ReportTotals => ({
    count: Number(r.children),
    parentCount: parent ? Number(r.parents) : null,
    summaries: Object.fromEntries(
      report.summaries.map((s, i) => [s.key, summaryValue(report, s, r.values[i] ?? null)]),
    ),
  });
  const group = (r: (typeof levels)[number], level: 0 | 1): ReportGroup => {
    const value = level === 0 ? r.g0 : r.g1;
    return {
      value,
      label: value === null ? null : (labels[level]!.get(value)?.label ?? null),
      ...totalsOf(r),
      groups: [],
    };
  };
  const position = (level: 0 | 1, value: string | null) =>
    value === null ? Infinity : labels[level]!.get(value)!.position;
  const sorted = (rowsOf: typeof levels, level: 0 | 1) =>
    rowsOf
      .map((r) => group(r, level))
      .sort((a, b) => {
        const [x, y] = [position(level, a.value), position(level, b.value)];
        return x === y ? 0 : x - y;
      });
  const groups = sorted(first, 0);
  const children = new Map<string | null, typeof levels>();
  for (const r of second) children.set(r.g0, [...(children.get(r.g0) ?? []), r]);
  for (const g of groups) g.groups = sorted(children.get(g.value) ?? [], 1);

  return {
    rowCount: Number(grand.rows),
    totals: totalsOf(grand),
    groups,
    order: labels.map((l) => [...l.keys()]),
  };
}

/** Labels and positions of the group values, in display order. */
async function groupLabels(
  report: CheckedReport,
  level: 0 | 1,
  values: (string | null)[],
): Promise<Map<string, { label: string | null; position: number }>> {
  const grouping = report.groupings[level];
  const unique = [...new Set(values.filter((v) => v !== null))];
  if (!grouping || unique.length === 0) return new Map();
  const { field, dateUnit } = grouping;
  const { trx, locale } = scopeOf(report.scope, grouping.source)!;

  let labelOf: (value: string) => string | null = (value) => value;
  let rankOf: (value: string) => number = () => 0;
  if (dateUnit) {
    const { fiscalYearStartMonth } = report.dates;
    labelOf = (value) => periodLabel(value, dateUnit, fiscalYearStartMonth, locale);
    rankOf = (value) => Date.parse(value);
  } else if (field.type === 'picklist') {
    labelOf = (value) => formatFieldValue(field, value, { locale });
    rankOf = (value) => {
      const index = field.picklistValues.findIndex((v) => v.apiName === value);
      return index < 0 ? Infinity : index;
    };
  } else if (field.type === 'checkbox') {
    labelOf = (value) => formatFieldValue(field, value === 'true', { locale });
    rankOf = (value) => (value === 'true' ? 0 : 1);
  } else if (field.systemColumn) {
    const users = await loadUserRefs(trx, unique, locale);
    labelOf = (value) => userRefDisplay(users(value), locale);
  } else if (field.relatedObjectId) {
    const names = await trx
      .selectFrom('records')
      .select(['id', 'name'])
      .where('id', '=', sql<string>`any(${unique}::uuid[])`)
      .where('is_deleted', '=', false)
      .execute();
    const byId = new Map(names.map((n) => [n.id, n.name]));
    labelOf = (value) => byId.get(value) ?? null;
  }

  const collator = new Intl.Collator('ja', { numeric: true });
  const entries = unique.map((value) => ({
    value,
    label: labelOf(value),
    rank: rankOf(value),
  }));
  entries.sort(
    (a, b) =>
      (a.rank === b.rank ? 0 : a.rank - b.rank) ||
      collator.compare(a.label ?? '', b.label ?? '') ||
      (a.value < b.value ? -1 : 1),
  );
  return new Map(entries.map(({ value, label }, position) => [value, { label, position }]));
}

/** Averages get two decimals, except of currencies. */
const averagePlaces = (field: {
  type: string;
  rollUpResultType?: string | null;
  decimalPlaces: number | null;
}) => {
  const places = field.decimalPlaces ?? 0;
  const type = field.type === 'roll_up_summary' ? field.rollUpResultType : field.type;
  return type === 'currency' ? places : Math.max(places, 2);
};

function summaryValue(
  report: CheckedReport,
  { target, fn }: CheckedReport['summaries'][number],
  stored: string | null,
): RecordFieldValue {
  const value = stored === null ? null : normalizeDecimal(stored);
  const field =
    fn === 'avg' ? { ...target.field, decimalPlaces: averagePlaces(target.field) } : target.field;
  // Sums can have more digits than a field may: shown as they are.
  return {
    value: value ?? stored,
    display: formatFieldValue(field, value ?? stored, { locale: report.scope.main.locale }),
  };
}

export interface DetailRow {
  id: string | null;
  parentId: string | null;
  group: (string | null)[];
  main: RecordDetail | null;
  parent: RecordDetail | null;
}

/**
 * The first `limit` detail rows in the order of the groups, then the report's
 * order. Records have only the fields of the columns.
 */
export async function runRows(
  records: RecordsService,
  report: CheckedReport,
  order: string[][],
  limit: number,
): Promise<DetailRow[]> {
  const { main, parent } = report.scope;
  const { sort } = report;
  const created = parent ? sql`coalesce(r.created_at, p.created_at)` : sql`r.created_at`;
  const sortExpr = sort ? typedExpr(sort.target.field, aliasOf(sort.target)).expr : created;
  const direction = sort?.dir === 'asc' ? sql`asc` : sql`desc`;
  const position = (i: 0 | 1) => sql`
    left join unnest(${order[i] ?? []}::text[]) with ordinality
      as ${sql.ref(`k${i}`)} (value, n) on ${sql.ref(`k${i}.value`)} = ${sql.ref(`b.g${i}`)}
  `;
  const { rows } = await sql<{
    rid: string | null;
    pid: string | null;
    g0: string | null;
    g1: string | null;
  }>`
    select b.rid, b.pid, b.g0, b.g1
    from (${rowsSql(report, [sql`${sortExpr} as sort_value`])}) b ${position(0)} ${position(1)}
    order by k0.n nulls last, k1.n nulls last, b.sort_value ${direction} nulls last, b.rid, b.pid
    limit ${limit}
  `.execute(main.trx);

  const mainRecords = await loadRecords(
    records,
    report,
    'main',
    rows.map((r) => r.rid),
  );
  const parentRecords = await loadRecords(
    records,
    report,
    'parent',
    rows.map((r) => r.pid),
  );
  return rows.map((r) => ({
    id: r.rid,
    parentId: r.pid,
    group: [r.g0, r.g1].slice(0, report.groupings.length),
    main: (r.rid && mainRecords.get(r.rid)) || null,
    parent: (r.pid && parentRecords.get(r.pid)) || null,
  }));
}

/** The records with the column fields of one side; empty when no column needs them. */
async function loadRecords(
  records: RecordsService,
  report: CheckedReport,
  source: 'main' | 'parent',
  ids: (string | null)[],
): Promise<Map<string, RecordDetail>> {
  const found = new Map<string, RecordDetail>();
  const scope = scopeOf(report.scope, source);
  const fields = report.columns.filter((c) => c.source === source).map((c) => c.field);
  if (!scope || fields.length === 0) return found;
  const unique = [...new Set(ids.filter((id) => id !== null))];
  for (let i = 0; i < unique.length; i += BATCH) {
    const batch = unique.slice(i, i + BATCH);
    const rows: RecordRow[] = await scope.trx
      .selectFrom('records')
      .selectAll()
      .where('id', '=', sql<string>`any(${batch}::uuid[])`)
      .execute();
    for (const d of await records.details({ ...scope, fields }, rows)) found.set(d.id, d);
  }
  return found;
}
