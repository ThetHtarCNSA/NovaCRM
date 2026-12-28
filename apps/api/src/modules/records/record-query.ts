import {
  isFilterSupported,
  normalizeDate,
  normalizeDateTime,
  normalizeDecimal,
  normalizeSearchText,
  normalizeTime,
  RECORD_FILTER_OPERATORS,
  RECORD_LIST_LIMITS,
  RECORD_SYSTEM_SORT_KEYS,
  type RecordFilterOperator,
  SEARCHABLE_FIELD_TYPES,
  SORTABLE_FIELD_TYPES,
} from '@novacrm/shared';
import { type RawBuilder, sql } from 'kysely';
import { z } from 'zod';
import { AppError, type FieldError } from '../../common/app-error';
import type { RecordField } from './record-fields';

/**
 * Query string of GET /records/:object, turned into SQL parts (always
 * parameterised; field api_names are bound values, never SQL text):
 *
 *   limit=50                 1–200
 *   cursor=…                 nextCursor of the previous page
 *   sort=Amount&dir=desc     a sortable field or createdAt / updatedAt (default createdAt desc)
 *   q=さくら                  search in the record name and text fields (compared as
 *                            normalizeSearchText(): サクラ, ｻｸﾗ and さくら are the same)
 *   f.<Field>.<op>=<value>   eq · contains · gte · lte (repeat for several)
 *
 * `view=…` (a list view) is resolved by RecordsService.prepareList(); its
 * order is used when the query has no `sort`.
 *
 * Only fields the caller can see may be sorted, searched or filtered.
 * Sorting casts by type (numeric, date, timestamptz, time, boolean; text
 * types use the ICU Japanese collation TEXT_SORT_COLLATION), blanks last in
 * both directions, ties broken by id; the cursor is a keyset (last sort
 * value + id), so pages never skip or repeat rows.
 */

/**
 * Collation of text sorts: ICU (built into PostgreSQL 17, also on Neon / RDS),
 * so the order does not depend on the server's OS locale. Japanese rules:
 * hiragana / katakana by reading order, Latin letters ignoring case.
 */
export const TEXT_SORT_COLLATION = 'ja-x-icu';
const collate = sql.raw(`collate "${TEXT_SORT_COLLATION}"`);

/** SQL type a sort / filter expression is compared as (a fixed list, never user text). */
type SqlType = 'text' | 'numeric' | 'date' | 'timestamptz' | 'time' | 'boolean' | 'int';

export interface SortSpec {
  key: string;
  dir: 'asc' | 'desc';
  expr: RawBuilder<unknown>;
  type: SqlType;
}

interface Cursor {
  /** Sort key and direction the cursor was made for. */
  s: string;
  d: 'asc' | 'desc';
  /** Sort value of the last row as SQL text (null = blank). */
  v: string | null;
  id: string;
}

export interface ListQuery {
  limit: number;
  sort: SortSpec;
  /** Search and filter conditions besides object / is_deleted (AND); the count uses them too. */
  where: RawBuilder<boolean>[];
  /** Rows after the `cursor` (null on the first page). */
  after: RawBuilder<boolean> | null;
}

/** `records` in the FROM clause: r, or p for the parent of a report's row. */
export type RecordAlias = 'r' | 'p';

/** The stored text value of a field ("Name" and the system fields are columns of records). */
export function textExpr(field: RecordField, row: RecordAlias = 'r'): RawBuilder<string | null> {
  // A fixed list of column names (SystemColumn), never user text.
  if (field.systemColumn) return sql<string>`${sql.ref(`${row}.${field.systemColumn}`)}::text`;
  return field.isNameField
    ? sql<string>`${sql.ref(`${row}.name`)}`
    : sql<string | null>`(${sql.ref(`${row}.data`)} ->> ${field.apiName})`;
}

export function typedExpr(
  field: RecordField,
  row: RecordAlias = 'r',
): { expr: RawBuilder<unknown>; type: SqlType } {
  const text = textExpr(field, row);
  if (field.systemColumn) {
    const column = sql.ref(`${row}.${field.systemColumn}`);
    if (field.type === 'datetime') return { expr: column, type: 'timestamptz' };
    // Owner / Created By / Last Modified By: the user's name.
    return {
      expr: sql`(select concat_ws(' ', u.last_name, u.first_name) from users u where u.id = ${column}) ${collate}`,
      type: 'text',
    };
  }
  switch (field.type) {
    case 'number':
    case 'currency':
    case 'percent':
    case 'roll_up_summary':
      return { expr: sql`(${text})::numeric`, type: 'numeric' };
    case 'date':
      return { expr: sql`(${text})::date`, type: 'date' };
    case 'datetime':
      return { expr: sql`(${text})::timestamptz`, type: 'timestamptz' };
    case 'time':
      return { expr: sql`(${text})::time`, type: 'time' };
    case 'checkbox':
      return { expr: sql`(${text})::boolean`, type: 'boolean' };
    case 'picklist':
      // Defined order of the values (unknown values sort with blanks).
      return {
        expr: sql`array_position(${field.picklistValues.map((v) => v.apiName)}::text[], ${text})`,
        type: 'int',
      };
    case 'lookup':
    case 'master_detail':
      // The related record's name. The cast is not leakproof, so under RLS it must be done apart
      // (offset 0) or the primary key is not used: a scan of all records for every row.
      return {
        expr: sql`(
          select rr.name from (select (${text})::uuid as id offset 0) k
          join records rr on rr.id = k.id where not rr.is_deleted
        ) ${collate}`,
        type: 'text',
      };
    default:
      return { expr: sql`(${text}) ${collate}`, type: 'text' };
  }
}

/** Whether a cursor's sort value can be cast to the SQL type (else 400, never a SQL error). */
function validSqlValue(type: SqlType, v: string): boolean {
  switch (type) {
    case 'numeric':
      return normalizeDecimal(v) !== null;
    case 'date':
      return normalizeDate(v) !== null;
    case 'timestamptz':
      return !Number.isNaN(Date.parse(v));
    case 'time':
      return /^\d{2}:\d{2}:\d{2}(\.\d{1,6})?$/.test(v);
    case 'boolean':
      return v === 'true' || v === 'false';
    case 'int':
      return /^\d{1,9}$/.test(v);
    case 'text':
      return true;
  }
}

const cursorSchema = z.strictObject({
  s: z.string().max(100),
  d: z.enum(['asc', 'desc']),
  v: z.string().max(10_000).nullable(),
  id: z.uuid(),
});

export function encodeCursor(sort: SortSpec, value: string | null, id: string): string {
  const cursor: Cursor = { s: sort.key, d: sort.dir, v: value, id };
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(text: string, sort: SortSpec): Cursor | null {
  try {
    const parsed = cursorSchema.safeParse(
      JSON.parse(Buffer.from(text, 'base64url').toString('utf8')),
    );
    if (!parsed.success) return null;
    const c = parsed.data;
    if (c.s !== sort.key || c.d !== sort.dir) return null;
    if (c.v !== null && !validSqlValue(sort.type, c.v)) return null;
    return c;
  } catch {
    return null;
  }
}

/**
 * Rows after the cursor in ORDER BY expr <dir> NULLS LAST, id <dir>:
 * - after a value: greater (asc) / smaller (desc) values, the same value with
 *   a later id, then every blank;
 * - after a blank: only blanks with a later id.
 */
function afterCursor(sort: SortSpec, cursor: Cursor): RawBuilder<boolean> {
  const op = sort.dir === 'asc' ? sql`>` : sql`<`;
  const id = sql`${cursor.id}::uuid`;
  if (cursor.v === null) return sql<boolean>`(${sort.expr} is null and r.id ${op} ${id})`;
  const v = sql`${cursor.v}::${sql.raw(sort.type)}`;
  return sql<boolean>`(${sort.expr} ${op} ${v} or (${sort.expr} = ${v} and r.id ${op} ${id}) or ${sort.expr} is null)`;
}

function single(value: unknown): string | undefined {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : undefined;
  return typeof value === 'string' ? value : undefined;
}

function all(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  return typeof value === 'string' ? [value] : [];
}

/** LIKE pattern that matches `text` literally anywhere (\ % _ escaped). */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** One filter condition; null when the value does not fit the field type. */
function filterCondition(
  field: RecordField,
  op: RecordFilterOperator,
  raw: string,
): RawBuilder<boolean> | null {
  const text = textExpr(field);
  const compare = (expr: RawBuilder<unknown>, value: unknown, type: SqlType) => {
    const v = sql`${value}::${sql.raw(type)}`;
    if (op === 'gte') return sql<boolean>`${expr} >= ${v}`;
    if (op === 'lte') return sql<boolean>`${expr} <= ${v}`;
    return sql<boolean>`${expr} = ${v}`;
  };
  switch (field.type) {
    case 'number':
    case 'currency':
    case 'percent':
    case 'roll_up_summary': {
      const v = normalizeDecimal(raw);
      return v === null ? null : compare(sql`(${text})::numeric`, v, 'numeric');
    }
    case 'date': {
      const v = normalizeDate(raw);
      return v === null ? null : compare(sql`(${text})::date`, v, 'date');
    }
    case 'datetime': {
      const v = normalizeDateTime(raw);
      return v === null ? null : compare(sql`(${text})::timestamptz`, v, 'timestamptz');
    }
    case 'time': {
      const v = normalizeTime(raw);
      return v === null ? null : compare(sql`(${text})::time`, v, 'time');
    }
    case 'checkbox':
      if (raw !== 'true' && raw !== 'false') return null;
      return sql<boolean>`coalesce((${text})::boolean, false) = ${raw === 'true'}`;
    case 'picklist': {
      const found = field.picklistValues.find((v) => v.apiName.toLowerCase() === raw.toLowerCase());
      return sql<boolean>`${text} = ${found?.apiName ?? raw}`;
    }
    case 'multi_picklist': {
      const found = field.picklistValues.find((v) => v.apiName.toLowerCase() === raw.toLowerCase());
      return sql<boolean>`(r.data -> ${field.apiName}) @> ${JSON.stringify([found?.apiName ?? raw])}::jsonb`;
    }
    case 'lookup':
    case 'master_detail':
      if (!z.uuid().safeParse(raw).success) return null;
      return sql<boolean>`${text} = ${raw.toLowerCase()}`;
    default:
      // Text types: case-insensitive.
      if (op === 'contains') return sql<boolean>`${text} ilike ${containsPattern(raw)}`;
      return sql<boolean>`lower(${text}) = lower(${raw})`;
  }
}

/**
 * Parses the list query. `canSortByLookup(field)` says whether the related
 * object's names may be used to sort (the caller can read it).
 * `defaultSort` replaces the default order (a list view's).
 * Throws 400 VALIDATION_FAILED with every problem in details.fields.
 */
export function parseListQuery(
  query: Record<string, unknown>,
  fields: readonly RecordField[],
  canSortByLookup: (field: RecordField) => boolean,
  defaultSort: SortSpec | null = null,
): ListQuery {
  const errors: FieldError[] = [];
  const visible = fields.filter((f) => f.visible);
  const findField = (name: string) =>
    visible.find((f) => f.apiName.toLowerCase() === name.toLowerCase());

  // limit
  let limit: number = RECORD_LIST_LIMITS.defaultLimit;
  const limitText = single(query.limit);
  if (limitText !== undefined) {
    const n = Number(limitText);
    if (!/^\d+$/.test(limitText) || n < 1 || n > RECORD_LIST_LIMITS.maxLimit) {
      errors.push({ path: 'limit', code: 'FIELD_INVALID' });
    } else {
      limit = n;
    }
  }

  // sort
  const dirText = single(query.dir) ?? (query.sort === undefined ? 'desc' : 'asc');
  const dir = dirText === 'asc' || dirText === 'desc' ? dirText : null;
  if (!dir) errors.push({ path: 'dir', code: 'FIELD_INVALID' });
  const sortKey = single(query.sort) ?? 'createdAt';
  let sort: SortSpec = {
    key: 'createdAt',
    dir: dir ?? 'desc',
    expr: sql`r.created_at`,
    type: 'timestamptz',
  };
  const system = RECORD_SYSTEM_SORT_KEYS.find((k) => k.toLowerCase() === sortKey.toLowerCase());
  if (query.sort === undefined && defaultSort) {
    sort = defaultSort;
  } else if (system) {
    sort = {
      ...sort,
      key: system,
      expr: system === 'createdAt' ? sql`r.created_at` : sql`r.updated_at`,
    };
  } else {
    const field = findField(sortKey);
    if (!field) {
      errors.push({ path: 'sort', code: 'FIELD_UNKNOWN' });
    } else if (
      !SORTABLE_FIELD_TYPES.includes(field.type) ||
      ((field.type === 'lookup' || field.type === 'master_detail') &&
        !field.systemColumn &&
        !canSortByLookup(field))
    ) {
      errors.push({ path: 'sort', code: 'FIELD_NOT_SORTABLE' });
    } else {
      sort = { key: field.apiName, dir: dir ?? 'asc', ...typedExpr(field) };
    }
  }

  const where: RawBuilder<boolean>[] = [];

  // search
  const q = single(query.q)?.trim();
  if (q) {
    if (q.length > RECORD_LIST_LIMITS.searchMaxLength) {
      errors.push({
        path: 'q',
        code: 'FIELD_TOO_LONG',
        params: { max: RECORD_LIST_LIMITS.searchMaxLength },
      });
    } else {
      const pattern = containsPattern(normalizeSearchText(q));
      // The SQL twin of normalizeSearchText() (migration 0015).
      const contains = (text: RawBuilder<string | null>) =>
        sql`search_normalize(${text}) like ${pattern}`;
      const searched = visible.filter(
        (f) => !f.isNameField && SEARCHABLE_FIELD_TYPES.includes(f.type),
      );
      where.push(
        sql<boolean>`(${sql.join(
          [contains(sql<string>`r.name`), ...searched.map((f) => contains(textExpr(f)))],
          sql` or `,
        )})`,
      );
    }
  }

  // filters: f.<Field>.<op>=<value>
  for (const [key, rawValue] of Object.entries(query)) {
    if (!key.startsWith('f.')) continue;
    const dot = key.lastIndexOf('.');
    const name = key.slice(2, dot > 1 ? dot : undefined);
    const op = dot > 1 ? key.slice(dot + 1) : '';
    const field = findField(name);
    if (!field) {
      errors.push({ path: key, code: 'FIELD_UNKNOWN' });
      continue;
    }
    if (
      !(RECORD_FILTER_OPERATORS as readonly string[]).includes(op) ||
      !isFilterSupported(field.type, op as RecordFilterOperator)
    ) {
      errors.push({ path: key, code: 'FIELD_NOT_FILTERABLE' });
      continue;
    }
    for (const value of all(rawValue)) {
      if (value.length > RECORD_LIST_LIMITS.filterValueMaxLength) {
        errors.push({
          path: key,
          code: 'FIELD_TOO_LONG',
          params: { max: RECORD_LIST_LIMITS.filterValueMaxLength },
        });
        continue;
      }
      const condition = filterCondition(field, op as RecordFilterOperator, value);
      if (condition) where.push(condition);
      else errors.push({ path: key, code: 'FIELD_INVALID' });
    }
  }

  // cursor (needs the final sort)
  let after: RawBuilder<boolean> | null = null;
  const cursorText = single(query.cursor);
  if (cursorText !== undefined && errors.length === 0) {
    const cursor = decodeCursor(cursorText, sort);
    if (!cursor) errors.push({ path: 'cursor', code: 'FIELD_INVALID_CURSOR' });
    else after = afterCursor(sort, cursor);
  }

  if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);
  return { limit, sort, where, after };
}
