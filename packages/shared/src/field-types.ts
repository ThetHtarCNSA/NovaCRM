import { z } from 'zod';

/**
 * All 24 field type keys (matching Salesforce).
 * The full registry (storage shape, validator, UI input, formatter, options)
 * is implemented in Milestone 3.
 */
export const FIELD_TYPE_KEYS = [
  'auto_number',
  'formula',
  'roll_up_summary',
  'lookup',
  'master_detail',
  'external_lookup',
  'checkbox',
  'currency',
  'date',
  'datetime',
  'email',
  'geolocation',
  'number',
  'percent',
  'phone',
  'picklist',
  'multi_picklist',
  'text',
  'text_area',
  'long_text_area',
  'rich_text_area',
  'encrypted_text',
  'time',
  'url',
] as const;

export const fieldTypeKeySchema = z.enum(FIELD_TYPE_KEYS);

export type FieldTypeKey = z.infer<typeof fieldTypeKeySchema>;

export function isFieldTypeKey(value: unknown): value is FieldTypeKey {
  return fieldTypeKeySchema.safeParse(value).success;
}
