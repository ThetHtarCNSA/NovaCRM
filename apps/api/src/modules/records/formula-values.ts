import {
  type CheckFormulaResult,
  checkFormula,
  DEFAULT_TIME_ZONE,
  type DisplayOptions,
  evaluateCheckedFormula,
  type FieldPathResolver,
  fieldKey,
  type FormulaFieldMeta,
  formulaResultValue,
  formatUserName,
  type RecordFieldValue,
  type RecordLocale,
  SYSTEM_FIELDS,
} from '@novacrm/shared';
import { type Selectable, sql, type Transaction } from 'kysely';
import type { Database, RecordsTable } from '../../database/database';
import { LoadedFormulaSchema, USER_OBJECT_ID } from '../metadata/formula-metadata';
import type { ObjectRow } from '../metadata/metadata-rows';
import type { RecordField } from './record-fields';

type Trx = Transaction<Database>;
type RecordRow = Selectable<RecordsTable>;

/** A record (or user) as formulas read it: values by field api_name. */
interface FormulaRecord {
  objectId: string;
  values: Record<string, unknown>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A chain of lookup fields from the read records, and the object it ends at. */
interface ParentPath {
  /** Lookup / master-detail field API names, in order. */
  fields: string[];
  /** id of the object the last field points at. */
  objectId: string;
}

/**
 * Formula field values of records when they are read (list, detail, related
 * lists, API responses), Milestone 5-C.
 *
 * - Metadata: the object and every object its formulas reach (LoadedFormulaSchema).
 * - Parent records: loaded in batches, one query per relationship level for
 *   all the records of the page (no N+1), in the request's transaction (RLS:
 *   another tenant's record is never read). Deleted parents are blank.
 * - Users (Owner.Name, CreatedBy.Email, …) are parents too: one query per
 *   level, only the name and email columns.
 * - System mode (Salesforce): the formula reads parent fields whatever the
 *   caller's object permissions and field-level security; only the formula
 *   field's own FLS applies.
 * - TODAY() / NOW() in Asia/Tokyo. A runtime error shows "#Error!" for that
 *   field only.
 */
export class FormulaValues {
  private readonly parents = new Map<string, FormulaRecord>();
  private readonly checked = new Map<string, CheckFormulaResult>();
  private readonly checkedCache = new Map<string, CheckFormulaResult>();
  private readonly now = new Date();

  private constructor(
    private readonly schema: LoadedFormulaSchema,
    private readonly paths: ParentPath[],
    private readonly locale: RecordLocale,
  ) {}

  /** Prepares the formula fields `fields` of `object` (null when there are none); `locale`: order of user names. */
  static async prepare(
    trx: Trx,
    object: ObjectRow,
    fields: readonly RecordField[],
    locale: RecordLocale = 'ja',
  ): Promise<FormulaValues | null> {
    const formulas = fields.filter((f) => f.type === 'formula');
    if (formulas.length === 0) return null;
    const schema = await LoadedFormulaSchema.load(
      trx,
      object,
      formulas.map((f) => String(f.config.formula ?? '')),
    );
    const resolver = schema.resolver;
    const paths = new Map<string, ParentPath>();
    for (const f of formulas) {
      const meta = schema.fields.find((m) => m.apiName === f.apiName);
      if (meta) collectPaths(resolver, schema, object.api_name, meta, [], paths, new Set());
    }
    return new FormulaValues(
      schema,
      [...paths.values()].sort((a, b) => a.fields.length - b.fields.length),
      locale,
    );
  }

  /** Lookup chains the formulas read (for tests and diagnostics). */
  get parentPaths(): readonly string[][] {
    return this.paths.map((p) => p.fields);
  }

  /** Parent records loaded so far (for tests). */
  get loadedParentCount(): number {
    return this.parents.size;
  }

  /** Loads the parent records of `rows`: one query per relationship level. */
  async loadParents(trx: Trx, rows: readonly RecordRow[]): Promise<void> {
    const maxLevel = this.paths.at(-1)?.fields.length ?? 0;
    for (let level = 1; level <= maxLevel; level += 1) {
      const ids = new Set<string>();
      const userIds = new Set<string>();
      for (const path of this.paths.filter((p) => p.fields.length === level)) {
        for (const row of rows) {
          const from = this.walk(toFormulaRecord(row), path.fields.slice(0, -1));
          const id = from?.values[path.fields.at(-1)!];
          if (typeof id !== 'string' || !UUID.test(id) || this.parents.has(id)) continue;
          (path.objectId === USER_OBJECT_ID ? userIds : ids).add(id);
        }
      }
      if (userIds.size > 0) await this.loadUsers(trx, [...userIds]);
      if (ids.size === 0) continue;
      const found = await trx
        .selectFrom('records')
        .selectAll()
        .where('id', '=', sql<string>`any(${[...ids]}::uuid[])`)
        .where('is_deleted', '=', false)
        .execute();
      for (const parent of found) this.parents.set(parent.id, toFormulaRecord(parent));
    }
  }

  /** Users read by formulas: never more columns than USER_FORMULA_FIELDS needs. */
  private async loadUsers(trx: Trx, ids: string[]): Promise<void> {
    const found = await trx
      .selectFrom('users')
      .select(['id', 'last_name', 'first_name', 'email'])
      .where('id', 'in', ids)
      .execute();
    for (const u of found) {
      const name = formatUserName({ lastName: u.last_name, firstName: u.first_name }, this.locale);
      this.parents.set(u.id, { objectId: USER_OBJECT_ID, values: { Name: name, Email: u.email } });
    }
  }

  /**
   * The record reached from `row` through `fields`, or null when a lookup on
   * the way is blank or its record missing, deleted or of another object.
   */
  private walk(row: FormulaRecord, fields: readonly string[]): FormulaRecord | null {
    let current: FormulaRecord = row;
    for (let i = 0; i < fields.length; i += 1) {
      const id = current.values[fields[i]!];
      const next = typeof id === 'string' ? this.parents.get(id) : undefined;
      if (!next) return null;
      const expected = this.paths.find(
        (p) => p.fields.length === i + 1 && p.fields.every((f, j) => f === fields[j]),
      );
      if (expected && next.objectId !== expected.objectId) return null;
      current = next;
    }
    return current;
  }

  /** The value of a formula field of `row` (call loadParents first). */
  value(row: RecordRow, field: RecordField, display: DisplayOptions): RecordFieldValue {
    const objectApiName = this.schema.object.api_name;
    const meta = this.schema.fields.find((m) => m.apiName === field.apiName);
    if (!meta?.returnType) return { value: null, display: null };
    const record = toFormulaRecord(row);
    const resolver = this.schema.resolver;
    let checked = this.checked.get(meta.apiName);
    if (!checked) {
      checked = checkFormula(meta.formula ?? '', {
        fields: this.schema.fields,
        objectApiName,
        resolver,
        returnType: meta.returnType,
      });
      this.checked.set(meta.apiName, checked);
    }
    const result = checked.ok
      ? evaluateCheckedFormula(checked, record.values, {
          fields: this.schema.fields,
          objectApiName,
          resolver,
          returnType: meta.returnType,
          blankHandling: meta.blankHandling,
          decimalPlaces: meta.decimalPlaces,
          now: this.now,
          timeZone: DEFAULT_TIME_ZONE,
          checkedCache: this.checkedCache,
          parentRecord: (path) => this.walk(record, path)?.values ?? null,
        })
      : checked;
    return formulaResultValue(field, result, display);
  }
}

/** records.data with the record name as `Name` and the system fields (what formulas read). */
function toFormulaRecord(row: RecordRow): FormulaRecord {
  const values: Record<string, unknown> = { ...row.data, Name: row.name };
  for (const { apiName, column } of SYSTEM_FIELDS) {
    const value = row[column];
    values[apiName] = value instanceof Date ? value.toISOString() : value;
  }
  return { objectId: row.object_id, values };
}

/**
 * Adds the lookup chains a formula field reads (through the formula fields
 * it uses too, on the same record or a parent), prefixed with `prefix`.
 */
function collectPaths(
  resolver: FieldPathResolver,
  schema: LoadedFormulaSchema,
  objectApiName: string,
  field: FormulaFieldMeta,
  prefix: readonly string[],
  out: Map<string, ParentPath>,
  visiting: Set<string>,
): void {
  const key = `${prefix.join('.')}|${fieldKey(objectApiName, field.apiName)}`;
  if (visiting.has(key)) return;
  visiting.add(key);
  const parsed = checkFormula(field.formula ?? '', {
    fields: schema.fieldsOf(objectApiName) ?? [],
    objectApiName,
    resolver,
  });
  if (!parsed.ok) return;
  for (const reference of parsed.references) {
    const resolved = resolver.resolve(objectApiName, reference);
    if ('error' in resolved) continue;
    const chain = [...prefix];
    for (const rel of resolved.relationships) {
      chain.push(rel.apiName);
      const objectId = rel.relatedObject ? schema.objectId(rel.relatedObject) : undefined;
      const pathKey = chain.join('.');
      if (objectId && !out.has(pathKey)) out.set(pathKey, { fields: [...chain], objectId });
    }
    if (resolved.field.type === 'formula') {
      collectPaths(resolver, schema, resolved.objectApiName, resolved.field, chain, out, visiting);
    }
  }
}
