import {
  formatFieldValue,
  GLOBAL_SEARCH_FIELD_TYPES,
  normalizeSearchText,
  type RecordLocale,
  type SearchMatch,
  type SearchObject,
} from '@novacrm/shared';
import type { ObjectRow } from '../metadata/metadata-rows';
import { type RecordField, storedValue } from '../records/record-fields';
import type { RecordRow } from '../records/records.service';

export function toSearchObject(o: ObjectRow): SearchObject {
  return {
    apiName: o.api_name,
    labelJa: o.label_ja,
    labelEn: o.label_en,
    pluralJa: o.plural_ja,
    pluralEn: o.plural_en,
    color: o.color,
  };
}

/** Normalized texts a field's stored value is found by (picklists: the labels in both languages). */
function searchTexts(field: RecordField, stored: unknown): string[] {
  if (field.type === 'picklist' || field.type === 'multi_picklist') {
    const values = Array.isArray(stored) ? stored : [stored];
    return field.picklistValues
      .filter((v) => values.includes(v.apiName))
      .flatMap((v) => [normalizeSearchText(v.labelJa), normalizeSearchText(v.labelEn)]);
  }
  return typeof stored === 'string' ? [normalizeSearchText(stored)] : [];
}

/**
 * Field-level security of the search: the index (search_records()) knows the
 * values of every field, so each candidate is checked again here with only
 * the fields the caller can see. Every word must be in one of them.
 *
 * Returns null when the record must not be shown; otherwise the field that
 * explains the hit (null when the record name holds every word).
 */
export function matchVisibleFields(
  row: RecordRow,
  fields: readonly RecordField[],
  words: readonly string[],
  display: { locale: RecordLocale; timeZone: string },
): { match: SearchMatch | null } | null {
  const name = normalizeSearchText(row.name);
  const missing = words.filter((w) => !name.includes(w));
  if (missing.length === 0) return { match: null };

  const others = fields
    .filter((f) => f.visible && !f.isNameField && GLOBAL_SEARCH_FIELD_TYPES.includes(f.type))
    .map((field) => ({ field, texts: searchTexts(field, storedValue(row, field)) }));
  const found = missing.map((w) =>
    others.find(({ texts }) => texts.some((text) => text.includes(w))),
  );
  if (found.some((f) => f === undefined)) return null;
  const { field } = found[0]!;
  return {
    match: {
      fieldApiName: field.apiName,
      labelJa: field.labelJa,
      labelEn: field.labelEn,
      display: formatFieldValue(field, storedValue(row, field), display) ?? '',
    },
  };
}
