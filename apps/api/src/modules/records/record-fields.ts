import {
  type RecordFieldMeta,
  type RollUpFunction,
  rollUpResultType,
  type SystemColumn,
} from '@novacrm/shared';
import type { Selectable, Transaction } from 'kysely';
import type { Database, RecordsTable } from '../../database/database';
import type { FieldAccess } from '../permissions/permission.service';

/** A field of the object as the records API sees it (metadata + caller's FLS). */
export interface RecordField extends RecordFieldMeta {
  id: string;
  labelJa: string;
  labelEn: string;
  required: boolean;
  /** Maps to records.name (api_name "Name"). */
  isNameField: boolean;
  /** field_definitions.is_custom (api_name ends in __c). */
  isCustom: boolean;
  defaultValue: string | null;
  helpText: string | null;
  visibleLines: number | null;
  /** Position on the object's default page layout (0-based); null when not on it. */
  layoutOrder: number | null;
  /** System fields (OwnerId, CreatedById, …): the `records` column with the value. */
  systemColumn: SystemColumn | null;
  /** The master-detail field whose record decides the owner (the object's first one). */
  isPrimaryMaster: boolean;
  /** Lookup / master-detail: the related object (null for system lookups to User). */
  relatedObjectId: string | null;
  /** Unique or External ID (has a unique index on records). */
  indexed: boolean;
  /** "Track history" is on (effective only while the object tracks history). */
  trackHistory: boolean;
  visible: boolean;
  readOnly: boolean;
}

/** The stored value of a field: a column (record name, system fields) or a key of `data`. */
export function storedValue(row: Selectable<RecordsTable>, field: RecordField): unknown {
  if (field.isNameField) return row.name;
  if (!field.systemColumn) return row.data[field.apiName] ?? null;
  const value = row[field.systemColumn];
  return value instanceof Date ? value.toISOString() : value;
}

/**
 * Every field of an object in field order
 * with picklist values, layout position and the caller's FLS. On a detail
 * object OwnerId is read-only for everyone: the master decides the owner.
 */
export async function loadRecordFields(
  trx: Transaction<Database>,
  objectId: string,
  access: Map<string, FieldAccess>,
): Promise<RecordField[]> {
  const rows = await trx
    .selectFrom('field_definitions')
    .selectAll()
    .where('object_id', '=', objectId)
    .orderBy('sort_order')
    .orderBy('api_name')
    .execute();
  const picklistIds = rows
    .filter((r) => r.type === 'picklist' || r.type === 'multi_picklist')
    .map((r) => r.id);
  const values =
    picklistIds.length === 0
      ? []
      : await trx
          .selectFrom('picklist_values')
          .select(['field_id', 'api_name', 'label_ja', 'label_en', 'is_active', 'is_default'])
          .where('field_id', 'in', picklistIds)
          .orderBy('sort_order')
          .orderBy('api_name')
          .execute();

  const layoutItems = await trx
    .selectFrom('page_layout_items as i')
    .innerJoin('page_layouts as l', (join) =>
      join.onRef('l.tenant_id', '=', 'i.tenant_id').onRef('l.id', '=', 'i.layout_id'),
    )
    .innerJoin('field_definitions as f', (join) =>
      join.onRef('f.tenant_id', '=', 'i.tenant_id').onRef('f.id', '=', 'i.field_id'),
    )
    .select('i.field_id')
    .where('l.object_id', '=', objectId)
    .where('l.is_default', '=', true)
    // Same order as the layout editor (defaultLayoutSummary).
    .orderBy('i.sort_order')
    .orderBy('f.api_name')
    .execute();
  const layoutOrder = new Map(layoutItems.map((item, index) => [item.field_id, index] as const));

  // Roll-ups are shown like the field they aggregate (COUNT: a whole number).
  const rollUps = rows.filter((r) => r.type === 'roll_up_summary');
  const aggregated = rollUps.length
    ? await trx
        .selectFrom('field_definitions')
        .select(['object_id', 'api_name', 'type', 'decimal_places'])
        .where(
          'object_id',
          'in',
          rollUps.map((r) => String(r.config.summarized_object_id)),
        )
        .where('type', 'in', ['number', 'currency', 'percent'])
        .execute()
    : [];
  const rollUpDisplay = (r: (typeof rows)[number]) => {
    const fn = r.config.function as RollUpFunction;
    if (fn === 'COUNT') return { type: rollUpResultType(fn, null), decimalPlaces: 0 };
    const source = aggregated.find(
      (a) =>
        a.object_id === r.config.summarized_object_id &&
        a.api_name.toLowerCase() === String(r.config.field_to_aggregate).toLowerCase(),
    );
    return {
      type: rollUpResultType(fn, source?.type ?? null),
      decimalPlaces: source?.decimal_places ?? 0,
    };
  };

  const primaryMaster = rows
    .filter((r) => r.type === 'master_detail')
    .sort((a, b) => a.created_at.getTime() - b.created_at.getTime() || (a.id < b.id ? -1 : 1))[0];

  return rows.map((r) => {
    const flags = access.get(r.id) ?? { visible: false, readOnly: true };
    const related = r.config.related_object_id;
    const rollUp = r.type === 'roll_up_summary' ? rollUpDisplay(r) : null;
    return {
      id: r.id,
      apiName: r.api_name,
      type: r.type,
      length: r.length,
      decimalPlaces: rollUp ? rollUp.decimalPlaces : r.decimal_places,
      ...(rollUp ? { rollUpResultType: rollUp.type } : {}),
      config: r.config,
      picklistValues: values
        .filter((v) => v.field_id === r.id)
        .map((v) => ({
          apiName: v.api_name,
          labelJa: v.label_ja,
          labelEn: v.label_en,
          isActive: v.is_active,
          isDefault: v.is_default,
        })),
      labelJa: r.label_ja,
      labelEn: r.label_en,
      required: r.required,
      isNameField: r.is_name_field,
      isCustom: r.is_custom,
      defaultValue: r.default_value,
      helpText: r.help_text,
      visibleLines: r.visible_lines,
      layoutOrder: layoutOrder.get(r.id) ?? null,
      systemColumn: r.system_column,
      isPrimaryMaster: r.id === primaryMaster?.id,
      relatedObjectId:
        (r.type === 'lookup' || r.type === 'master_detail') && typeof related === 'string'
          ? related
          : null,
      indexed: r.unique || r.external_id,
      trackHistory: r.track_history,
      visible: flags.visible,
      readOnly: flags.readOnly || (r.system_column === 'owner_id' && primaryMaster !== undefined),
    };
  });
}
