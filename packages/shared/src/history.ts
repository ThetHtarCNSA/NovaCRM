import { FIELD_TYPES, type FieldTypeKey, type LocalizedText } from './field-types';
import type { RecordFieldValue, RecordUserRef } from './records';
import { isAuditColumn, type SystemColumn } from './system-fields';

/**
 * Field history (Milestone 5-D): who changed which field of a record, when,
 * with the old and new display values. Written while the object has Track
 * Field History on, for the fields with "track history" on.
 */

export const HISTORY_LIMITS = {
  /** Tracked fields per object (same as Salesforce). */
  trackedFieldsPerObject: 20,
  defaultPageSize: 20,
  maxPageSize: 100,
} as const;

/**
 * Values people enter can be tracked (the owner too); computed ones (formula,
 * roll-up, auto number) and the audit system fields cannot.
 */
export function canTrackHistory(
  type: FieldTypeKey,
  systemColumn: SystemColumn | null = null,
): boolean {
  return !FIELD_TYPES[type].readOnly && !isAuditColumn(systemColumn);
}

/**
 * Types whose change is recorded without the values: long texts (like
 * Salesforce) and encrypted text (its value must never leave the field).
 */
export const HISTORY_WITHOUT_VALUES_TYPES: readonly FieldTypeKey[] = [
  'long_text_area',
  'rich_text_area',
  'encrypted_text',
];

export interface RecordHistoryField {
  apiName: string;
  labelJa: string;
  labelEn: string;
  type: FieldTypeKey;
}

/** One row of GET /records/:object/:id/history (newest first). */
export interface RecordHistoryEntry {
  id: string;
  event: 'created' | 'updated';
  at: string;
  user: RecordUserRef;
  /** The changed field; null for the "Created." row. */
  field: RecordHistoryField | null;
  /** false: only the fact of the change is known (see HISTORY_WITHOUT_VALUES_TYPES). */
  valuesRecorded: boolean;
  /** null when the field was blank, or when valuesRecorded is false. */
  oldValue: RecordFieldValue | null;
  newValue: RecordFieldValue | null;
  /** 「作成されました。」 / "Created." on the created row; null otherwise. */
  message: LocalizedText | null;
}

export interface RecordHistoryResponse {
  entries: RecordHistoryEntry[];
  /** Pass as `cursor` for the next page; null on the last page. */
  nextCursor: string | null;
  /** Rows the caller may see (all pages). */
  totalCount: number;
}
