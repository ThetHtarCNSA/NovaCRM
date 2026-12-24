import type { FieldTypeKey } from './field-types';

/**
 * System fields (Milestone 6-B): the owner and the audit fields every object
 * has, like Salesforce. They are rows of field_definitions (labels, layout,
 * field-level security, history work as for any standard field), but their
 * values are the columns of `records` named by `column`, never `records.data`.
 */

export const SYSTEM_COLUMNS = [
  'owner_id',
  'created_by',
  'created_at',
  'updated_by',
  'updated_at',
] as const;
export type SystemColumn = (typeof SYSTEM_COLUMNS)[number];

/**
 * The User object lookups of system fields point at. It is virtual: it has no
 * object_definitions row (so no tab, no Object Manager entry, no records API);
 * such a lookup has `config.related_object = 'User'` instead of a
 * `related_object_id`.
 */
export const USER_OBJECT = { apiName: 'User', labelJa: 'ユーザー', labelEn: 'User' } as const;

/** The only user fields formulas (and the Insert Field picker) can read. */
export const USER_FORMULA_FIELDS = [
  { apiName: 'Name', labelJa: '氏名', labelEn: 'Full Name', type: 'text' },
  { apiName: 'Email', labelJa: 'メール', labelEn: 'Email', type: 'email' },
] as const satisfies readonly {
  apiName: string;
  labelJa: string;
  labelEn: string;
  type: FieldTypeKey;
}[];

export interface SystemFieldSpec {
  apiName: string;
  column: SystemColumn;
  type: 'lookup' | 'datetime';
  labelJa: string;
  labelEn: string;
  /** On new default page layouts (the others are in the record page's footer). */
  inLayout: boolean;
}

export const SYSTEM_FIELDS: readonly SystemFieldSpec[] = [
  {
    apiName: 'OwnerId',
    column: 'owner_id',
    type: 'lookup',
    labelJa: '所有者',
    labelEn: 'Owner',
    inLayout: true,
  },
  {
    apiName: 'CreatedById',
    column: 'created_by',
    type: 'lookup',
    labelJa: '作成者',
    labelEn: 'Created By',
    inLayout: false,
  },
  {
    apiName: 'CreatedDate',
    column: 'created_at',
    type: 'datetime',
    labelJa: '作成日時',
    labelEn: 'Created Date',
    inLayout: false,
  },
  {
    apiName: 'LastModifiedById',
    column: 'updated_by',
    type: 'lookup',
    labelJa: '最終更新者',
    labelEn: 'Last Modified By',
    inLayout: false,
  },
  {
    apiName: 'LastModifiedDate',
    column: 'updated_at',
    type: 'datetime',
    labelJa: '最終更新日時',
    labelEn: 'Last Modified Date',
    inLayout: false,
  },
];

/** The audit fields (who / when) are set by the system only; the owner can be changed. */
export function isAuditColumn(column: SystemColumn | null | undefined): boolean {
  return column != null && column !== 'owner_id';
}
