import {
  API_NAME_PATTERN,
  type FieldSummary,
  type PageLayoutSummary,
  type PicklistValueSummary,
} from '@novacrm/shared';
import type { Selectable, Transaction } from 'kysely';
import { AppError } from '../../common/app-error';
import type {
  Database,
  FieldDefinitionsTable,
  ObjectDefinitionsTable,
  PicklistValuesTable,
} from '../../database/database';

/**
 * Row lookups and response mapping shared by the metadata services
 * (objects, fields, layouts). All queries run in the caller's tenant
 * transaction, so RLS applies.
 */

export type ObjectRow = Selectable<ObjectDefinitionsTable>;
export type FieldRow = Selectable<FieldDefinitionsTable>;
export type PicklistValueRow = Selectable<PicklistValuesTable>;

/**
 * Row lock: `update` while the row (or what belongs to it) changes, `share`
 * while something that points at it is created, so it cannot be deleted
 * between the check and the write.
 */
export type RowLock = 'update' | 'share';

const UNIQUE_VIOLATION = '23505';

/** True when `error` is a unique violation of one of the given constraints/indexes. */
export function isUniqueViolation(error: unknown, constraints: ReadonlySet<string>): boolean {
  const e = error as { code?: unknown; constraint?: unknown } | null;
  return (
    e?.code === UNIQUE_VIOLATION &&
    typeof e.constraint === 'string' &&
    constraints.has(e.constraint)
  );
}

/** The object by api_name, ignoring case; undefined when missing (or another tenant's). */
export async function findObjectOrNull(
  trx: Transaction<Database>,
  apiName: string,
  lock?: RowLock,
): Promise<ObjectRow | undefined> {
  if (!API_NAME_PATTERN.test(apiName)) return undefined;
  let query = trx
    .selectFrom('object_definitions')
    .selectAll()
    .where((eb) => eb(eb.fn('lower', ['api_name']), '=', apiName.toLowerCase()));
  if (lock === 'update') query = query.forUpdate();
  if (lock === 'share') query = query.forShare();
  return query.executeTakeFirst();
}

/** The object by api_name, ignoring case; 404 NOT_FOUND when missing. */
export async function findObject(
  trx: Transaction<Database>,
  apiName: string,
  lock?: RowLock,
): Promise<ObjectRow> {
  const row = await findObjectOrNull(trx, apiName, lock);
  if (!row) throw new AppError(404, 'NOT_FOUND');
  return row;
}

/** The object by id; undefined when missing (or another tenant's). */
export async function findObjectById(
  trx: Transaction<Database>,
  id: string,
  lock?: RowLock,
): Promise<ObjectRow | undefined> {
  let query = trx.selectFrom('object_definitions').selectAll().where('id', '=', id);
  if (lock === 'update') query = query.forUpdate();
  if (lock === 'share') query = query.forShare();
  return query.executeTakeFirst();
}

/** A field of the object by api_name, ignoring case; undefined when missing. */
export async function findFieldOrNull(
  trx: Transaction<Database>,
  objectId: string,
  apiName: string,
  lock?: RowLock,
): Promise<FieldRow | undefined> {
  if (!API_NAME_PATTERN.test(apiName)) return undefined;
  let query = trx
    .selectFrom('field_definitions')
    .selectAll()
    .where('object_id', '=', objectId)
    .where((eb) => eb(eb.fn('lower', ['api_name']), '=', apiName.toLowerCase()));
  if (lock === 'update') query = query.forUpdate();
  if (lock === 'share') query = query.forShare();
  return query.executeTakeFirst();
}

export async function findField(
  trx: Transaction<Database>,
  objectId: string,
  apiName: string,
  lock?: RowLock,
): Promise<FieldRow> {
  const row = await findFieldOrNull(trx, objectId, apiName, lock);
  if (!row) throw new AppError(404, 'NOT_FOUND');
  return row;
}

export function toPicklistValueSummary(v: PicklistValueRow): PicklistValueSummary {
  return {
    id: v.id,
    apiName: v.api_name,
    labelJa: v.label_ja,
    labelEn: v.label_en,
    sortOrder: v.sort_order,
    isDefault: v.is_default,
    isActive: v.is_active,
  };
}

export function toFieldSummary(f: FieldRow, picklistValues: PicklistValueSummary[]): FieldSummary {
  return {
    id: f.id,
    apiName: f.api_name,
    labelJa: f.label_ja,
    labelEn: f.label_en,
    type: f.type,
    isCustom: f.is_custom,
    isNameField: f.is_name_field,
    required: f.required,
    unique: f.unique,
    caseSensitive: f.case_sensitive,
    externalId: f.external_id,
    defaultValue: f.default_value,
    length: f.length,
    decimalPlaces: f.decimal_places,
    visibleLines: f.visible_lines,
    description: f.description,
    helpText: f.help_text,
    trackHistory: f.track_history,
    sortOrder: f.sort_order,
    inLayout: f.in_layout,
    config: f.config,
    picklistValues,
    ...(f.system_column ? { systemColumn: f.system_column } : {}),
    ...(f.type === 'roll_up_summary'
      ? {
          rollUpRecalc: {
            status: f.recalc_status ?? 'pending',
            error: f.recalc_error,
            finishedAt: f.recalc_finished_at?.toISOString() ?? null,
          },
        }
      : {}),
  };
}

/** Picklist values of the given fields, in display order, grouped by field id. */
export async function picklistValuesByField(
  trx: Transaction<Database>,
  fieldIds: readonly string[],
): Promise<Map<string, PicklistValueSummary[]>> {
  const rows = fieldIds.length
    ? await trx
        .selectFrom('picklist_values')
        .selectAll()
        .where('field_id', 'in', fieldIds)
        .orderBy('sort_order')
        .orderBy('api_name')
        .execute()
    : [];
  const byField = new Map<string, PicklistValueSummary[]>();
  for (const v of rows) {
    const list = byField.get(v.field_id) ?? [];
    list.push(toPicklistValueSummary(v));
    byField.set(v.field_id, list);
  }
  return byField;
}

/** The object's default page layout with its items in display order (null when none). */
export async function defaultLayoutSummary(
  trx: Transaction<Database>,
  objectId: string,
): Promise<PageLayoutSummary | null> {
  const layout = await trx
    .selectFrom('page_layouts')
    .selectAll()
    .where('object_id', '=', objectId)
    .where('is_default', '=', true)
    .executeTakeFirst();
  if (!layout) return null;
  const items = await trx
    .selectFrom('page_layout_items as i')
    .innerJoin('field_definitions as f', (join) =>
      join.onRef('f.tenant_id', '=', 'i.tenant_id').onRef('f.id', '=', 'i.field_id'),
    )
    .select(['i.field_id', 'f.api_name', 'i.sort_order'])
    .where('i.layout_id', '=', layout.id)
    .orderBy('i.sort_order')
    .orderBy('f.api_name')
    .execute();
  return {
    id: layout.id,
    apiName: layout.api_name,
    labelJa: layout.label_ja,
    labelEn: layout.label_en,
    items: items.map((i) => ({
      fieldId: i.field_id,
      fieldApiName: i.api_name,
      sortOrder: i.sort_order,
    })),
  };
}
