import { z } from 'zod';
import {
  autoNumberFormatError,
  type FieldTypeKey,
  FIELD_LIMITS,
  type RollUpRecalcStatus,
} from './field-types';
import type { SystemColumn } from './system-fields';

/*
 * Custom object metadata (Setup > Object Manager > New Custom Object),
 * CLAUDE.md §7. Shared by the API (validation) and the web UI (forms).
 */

export const OBJECT_LIMITS = {
  /** Object name without the `__c` suffix (same as Salesforce). */
  apiNameMaxLength: 40,
  labelMaxLength: 80,
  descriptionMaxLength: 1_000,
  helpUrlMaxLength: 1_000,
  autoNumberStartMax: 999_999_999,
} as const;

export const CUSTOM_SUFFIX = '__c';

/**
 * Letters, digits and single underscores; starts with a letter; does not end
 * with an underscore. ("a__b", "_a", "a_" are refused.)
 */
const OBJECT_BASE_NAME = /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*$/;

/**
 * Turns what the admin typed into the stored custom object api_name:
 * trims, removes ONE trailing "__c" (any case), checks the base name and
 * appends "__c". Returns null when the name is not allowed.
 *
 *   "Invoice"       -> "Invoice__c"
 *   "Invoice__C"    -> "Invoice__c"
 *   "Invoice__c__c" -> null (base "Invoice__c" has a double underscore)
 */
export function normalizeObjectApiName(input: string): string | null {
  let base = input.trim();
  if (base.toLowerCase().endsWith(CUSTOM_SUFFIX)) base = base.slice(0, -CUSTOM_SUFFIX.length);
  if (base.length === 0 || base.length > OBJECT_LIMITS.apiNameMaxLength) return null;
  if (!OBJECT_BASE_NAME.test(base)) return null;
  return `${base}${CUSTOM_SUFFIX}`;
}

/**
 * Help URLs open from the product UI, so only absolute https:// URLs are
 * allowed (no javascript:, data:, http:, relative paths or whitespace).
 * Returns the URL with a lower-case scheme, or null when it is not allowed.
 */
export function normalizeHelpUrl(input: string): string | null {
  const value = input.trim();
  // https:// + host (letters, digits, dots, hyphens; optional port) + optional
  // path/query/fragment without whitespace. No user:password@ part.
  const match = /^https:\/\/([A-Za-z0-9.-]+(?::\d{1,5})?)([/?#]\S*)?$/i.exec(value);
  if (!match || !/[A-Za-z0-9]/.test(match[1] ?? '')) return null;
  return `https://${value.slice('https://'.length)}`;
}

export const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

export const RECORD_NAME_TYPES = ['text', 'auto_number'] as const;
export type RecordNameType = (typeof RECORD_NAME_TYPES)[number];
export const DEPLOYMENT_STATUSES = ['in_development', 'deployed'] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];
export const HELP_TYPES = ['standard', 'url'] as const;
export type HelpType = (typeof HELP_TYPES)[number];

/** Error codes the API translates (ja/en); carried in zod issue params. */
type IssueCode =
  | 'FIELD_REQUIRED'
  | 'FIELD_API_NAME_INVALID'
  | 'FIELD_INVALID_URL'
  | 'FIELD_INVALID_COLOR'
  | 'FIELD_INVALID_AUTO_NUMBER_FORMAT';

const withCode = (code: IssueCode) => ({ params: { code } });

// --- Schema parts ------------------------------------------------------------------

const label = z.string().trim().min(1).max(OBJECT_LIMITS.labelMaxLength);
/** Empty text means "none". */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));

export const objectApiNameInputSchema = z.string().transform((value, ctx) => {
  const normalized = normalizeObjectApiName(value);
  if (normalized === null) {
    ctx.addIssue({
      code: 'custom',
      message: 'invalid object API name',
      ...withCode('FIELD_API_NAME_INVALID'),
    });
    return z.NEVER;
  }
  return normalized;
});

const helpUrl = z
  .string()
  .max(OBJECT_LIMITS.helpUrlMaxLength)
  .nullable()
  .transform((value, ctx) => {
    if (value === null || value.trim() === '') return null;
    const normalized = normalizeHelpUrl(value);
    if (normalized === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'https:// URL only',
        ...withCode('FIELD_INVALID_URL'),
      });
      return z.NEVER;
    }
    return normalized;
  });

const color = z
  .string()
  .nullable()
  .refine((v) => v === null || COLOR_PATTERN.test(v), {
    message: 'color must be #RRGGBB',
    ...withCode('FIELD_INVALID_COLOR'),
  })
  .transform((v) => (v === null ? null : v.toUpperCase()));

const autoNumberFormat = z
  .string()
  .trim()
  .max(FIELD_LIMITS.autoNumberFormatMaxLength)
  .nullable()
  .transform((v) => (v ? v : null));

const autoNumberStart = z.number().int().min(0).max(OBJECT_LIMITS.autoNumberStartMax);

/** Every setting of an object except its api_name, with the "New Custom Object" defaults. */
const settingsShape = {
  labelJa: label,
  labelEn: label,
  pluralJa: label,
  pluralEn: label,
  description: optionalText(OBJECT_LIMITS.descriptionMaxLength),
  // Context-sensitive help
  helpType: z.enum(HELP_TYPES),
  helpUrl,
  // Record name
  recordNameLabelJa: label,
  recordNameLabelEn: label,
  recordNameType: z.enum(RECORD_NAME_TYPES),
  autoNumberFormat,
  autoNumberStart,
  // Optional features
  allowReports: z.boolean(),
  allowActivities: z.boolean(),
  trackFieldHistory: z.boolean(),
  allowChatter: z.boolean(),
  // Object classification
  allowSharing: z.boolean(),
  allowBulkApi: z.boolean(),
  allowStreamingApi: z.boolean(),
  // Deployment / search
  deploymentStatus: z.enum(DEPLOYMENT_STATUSES),
  allowSearch: z.boolean(),
  // Creation options
  notesAndAttachments: z.boolean(),
  hasTab: z.boolean(),
  color,
};

export type ObjectSettingKey = keyof typeof settingsShape;
export const OBJECT_SETTING_KEYS = Object.keys(settingsShape) as ObjectSettingKey[];

/** The only settings of a standard object an admin may change. */
export const STANDARD_OBJECT_EDITABLE_SETTINGS: readonly ObjectSettingKey[] = [
  'labelJa',
  'labelEn',
  'pluralJa',
  'pluralEn',
  'description',
  'helpType',
  'helpUrl',
];

/** Defaults of Salesforce's "New Custom Object" page. */
export const NEW_OBJECT_DEFAULTS = {
  description: null,
  helpType: 'standard',
  helpUrl: null,
  recordNameLabelJa: '名前',
  recordNameLabelEn: 'Name',
  recordNameType: 'text',
  autoNumberFormat: null,
  autoNumberStart: 1,
  allowReports: false,
  allowActivities: false,
  trackFieldHistory: false,
  allowChatter: false,
  allowSharing: true,
  allowBulkApi: true,
  allowStreamingApi: true,
  deploymentStatus: 'in_development',
  allowSearch: false,
  notesAndAttachments: false,
  hasTab: false,
  color: null,
} as const satisfies Partial<Record<ObjectSettingKey, unknown>>;

export interface ObjectSettingIssue {
  path: ObjectSettingKey;
  code: IssueCode;
}

/**
 * Rules between settings, checked on create and on the merged result of an
 * update: a URL help type needs a URL; an auto number record name needs a
 * valid display format such as "INV-{0000}".
 */
export function objectSettingIssues(s: {
  helpType: HelpType;
  helpUrl: string | null;
  recordNameType: RecordNameType;
  autoNumberFormat: string | null;
}): ObjectSettingIssue[] {
  const issues: ObjectSettingIssue[] = [];
  if (s.helpType === 'url' && !s.helpUrl) issues.push({ path: 'helpUrl', code: 'FIELD_REQUIRED' });
  if (s.recordNameType === 'auto_number') {
    if (!s.autoNumberFormat) {
      issues.push({ path: 'autoNumberFormat', code: 'FIELD_REQUIRED' });
    } else if (autoNumberFormatError(s.autoNumberFormat)) {
      issues.push({ path: 'autoNumberFormat', code: 'FIELD_INVALID_AUTO_NUMBER_FORMAT' });
    }
  }
  return issues;
}

// --- Request bodies -------------------------------------------------------------------

/** Body of POST /metadata/objects. */
export const createObjectSchema = z
  .strictObject({
    apiName: objectApiNameInputSchema,
    labelJa: settingsShape.labelJa,
    labelEn: settingsShape.labelEn,
    pluralJa: settingsShape.pluralJa,
    pluralEn: settingsShape.pluralEn,
    description: settingsShape.description.optional().default(NEW_OBJECT_DEFAULTS.description),
    helpType: settingsShape.helpType.optional().default(NEW_OBJECT_DEFAULTS.helpType),
    helpUrl: settingsShape.helpUrl.optional().default(NEW_OBJECT_DEFAULTS.helpUrl),
    recordNameLabelJa: settingsShape.recordNameLabelJa
      .optional()
      .default(NEW_OBJECT_DEFAULTS.recordNameLabelJa),
    recordNameLabelEn: settingsShape.recordNameLabelEn
      .optional()
      .default(NEW_OBJECT_DEFAULTS.recordNameLabelEn),
    recordNameType: settingsShape.recordNameType
      .optional()
      .default(NEW_OBJECT_DEFAULTS.recordNameType),
    autoNumberFormat: settingsShape.autoNumberFormat
      .optional()
      .default(NEW_OBJECT_DEFAULTS.autoNumberFormat),
    autoNumberStart: settingsShape.autoNumberStart
      .optional()
      .default(NEW_OBJECT_DEFAULTS.autoNumberStart),
    allowReports: settingsShape.allowReports.optional().default(NEW_OBJECT_DEFAULTS.allowReports),
    allowActivities: settingsShape.allowActivities
      .optional()
      .default(NEW_OBJECT_DEFAULTS.allowActivities),
    trackFieldHistory: settingsShape.trackFieldHistory
      .optional()
      .default(NEW_OBJECT_DEFAULTS.trackFieldHistory),
    allowChatter: settingsShape.allowChatter.optional().default(NEW_OBJECT_DEFAULTS.allowChatter),
    allowSharing: settingsShape.allowSharing.optional().default(NEW_OBJECT_DEFAULTS.allowSharing),
    allowBulkApi: settingsShape.allowBulkApi.optional().default(NEW_OBJECT_DEFAULTS.allowBulkApi),
    allowStreamingApi: settingsShape.allowStreamingApi
      .optional()
      .default(NEW_OBJECT_DEFAULTS.allowStreamingApi),
    deploymentStatus: settingsShape.deploymentStatus
      .optional()
      .default(NEW_OBJECT_DEFAULTS.deploymentStatus),
    allowSearch: settingsShape.allowSearch.optional().default(NEW_OBJECT_DEFAULTS.allowSearch),
    notesAndAttachments: settingsShape.notesAndAttachments
      .optional()
      .default(NEW_OBJECT_DEFAULTS.notesAndAttachments),
    hasTab: settingsShape.hasTab.optional().default(NEW_OBJECT_DEFAULTS.hasTab),
    color: settingsShape.color.optional().default(NEW_OBJECT_DEFAULTS.color),
  })
  .superRefine((value, ctx) => {
    for (const issue of objectSettingIssues(value)) {
      ctx.addIssue({
        code: 'custom',
        path: [issue.path],
        message: issue.code,
        ...withCode(issue.code),
      });
    }
  });

/**
 * Body of PATCH /metadata/objects/:apiName: only the settings sent change.
 * `apiName` is accepted only to report FIELD_NOT_EDITABLE (it never changes).
 * Rules between settings are checked by the API on the merged result.
 */
export const updateObjectSchema = z.strictObject({
  apiName: z.unknown().optional(),
  labelJa: settingsShape.labelJa.optional(),
  labelEn: settingsShape.labelEn.optional(),
  pluralJa: settingsShape.pluralJa.optional(),
  pluralEn: settingsShape.pluralEn.optional(),
  description: settingsShape.description.optional(),
  helpType: settingsShape.helpType.optional(),
  helpUrl: settingsShape.helpUrl.optional(),
  recordNameLabelJa: settingsShape.recordNameLabelJa.optional(),
  recordNameLabelEn: settingsShape.recordNameLabelEn.optional(),
  recordNameType: settingsShape.recordNameType.optional(),
  autoNumberFormat: settingsShape.autoNumberFormat.optional(),
  autoNumberStart: settingsShape.autoNumberStart.optional(),
  allowReports: settingsShape.allowReports.optional(),
  allowActivities: settingsShape.allowActivities.optional(),
  trackFieldHistory: settingsShape.trackFieldHistory.optional(),
  allowChatter: settingsShape.allowChatter.optional(),
  allowSharing: settingsShape.allowSharing.optional(),
  allowBulkApi: settingsShape.allowBulkApi.optional(),
  allowStreamingApi: settingsShape.allowStreamingApi.optional(),
  deploymentStatus: settingsShape.deploymentStatus.optional(),
  allowSearch: settingsShape.allowSearch.optional(),
  notesAndAttachments: settingsShape.notesAndAttachments.optional(),
  hasTab: settingsShape.hasTab.optional(),
  color: settingsShape.color.optional(),
});

export type CreateObjectRequest = z.input<typeof createObjectSchema>;
export type CreateObjectInput = z.output<typeof createObjectSchema>;
export type UpdateObjectRequest = z.input<typeof updateObjectSchema>;
export type UpdateObjectInput = z.output<typeof updateObjectSchema>;

// --- Responses ------------------------------------------------------------------------

/** All settings of an object, as the API returns them. */
export interface ObjectSettings {
  labelJa: string;
  labelEn: string;
  pluralJa: string;
  pluralEn: string;
  description: string | null;
  helpType: HelpType;
  helpUrl: string | null;
  recordNameLabelJa: string;
  recordNameLabelEn: string;
  recordNameType: RecordNameType;
  autoNumberFormat: string | null;
  /** The next auto number (as a number; at most 999,999,999 + created records). */
  autoNumberNext: number;
  allowReports: boolean;
  allowActivities: boolean;
  trackFieldHistory: boolean;
  allowChatter: boolean;
  allowSharing: boolean;
  allowBulkApi: boolean;
  allowStreamingApi: boolean;
  deploymentStatus: DeploymentStatus;
  allowSearch: boolean;
  notesAndAttachments: boolean;
  hasTab: boolean;
  color: string | null;
}

/** One object in GET /metadata/objects. */
export interface ObjectSummary {
  id: string;
  apiName: string;
  isCustom: boolean;
  labelJa: string;
  labelEn: string;
  pluralJa: string;
  pluralEn: string;
  description: string | null;
  deploymentStatus: DeploymentStatus;
  hasTab: boolean;
  color: string | null;
  /** Number of fields of the object (the record-name field included). */
  fieldCount: number;
  updatedAt: string;
}

export interface PicklistValueSummary {
  id: string;
  apiName: string;
  labelJa: string;
  labelEn: string;
  sortOrder: number;
  isDefault: boolean;
  isActive: boolean;
}

export interface FieldSummary {
  id: string;
  apiName: string;
  labelJa: string;
  labelEn: string;
  type: FieldTypeKey;
  isCustom: boolean;
  isNameField: boolean;
  required: boolean;
  unique: boolean;
  caseSensitive: boolean;
  externalId: boolean;
  defaultValue: string | null;
  length: number | null;
  decimalPlaces: number | null;
  visibleLines: number | null;
  description: string | null;
  helpText: string | null;
  trackHistory: boolean;
  sortOrder: number;
  inLayout: boolean;
  config: Record<string, unknown>;
  /** Picklist and multi-select picklist fields only; empty otherwise. */
  picklistValues: PicklistValueSummary[];
  /** Roll-up summary fields only: state of the recalculation of every master record. */
  rollUpRecalc?: RollUpRecalcState;
  /** System fields only (OwnerId, CreatedById, …): the column of `records` with the value. */
  systemColumn?: SystemColumn;
}

/** Background recalculation of a roll-up summary field (Setup shows 再計算中 until ready). */
export interface RollUpRecalcState {
  status: RollUpRecalcStatus;
  /** Why the last recalculation failed (English, for the admin); null otherwise. */
  error: string | null;
  /** When the last recalculation finished (ISO); null while none has. */
  finishedAt: string | null;
}

export interface PageLayoutSummary {
  id: string;
  apiName: string;
  labelJa: string;
  labelEn: string;
  items: { fieldId: string; fieldApiName: string; sortOrder: number }[];
}

/**
 * A lookup or master-detail field of another object (or a self lookup) that
 * points at this object. Master-detail children are the objects a roll-up
 * summary on this object can summarize.
 */
export interface ChildRelationship {
  objectId: string;
  objectApiName: string;
  objectLabelJa: string;
  objectLabelEn: string;
  fieldId: string;
  fieldApiName: string;
  fieldLabelJa: string;
  fieldLabelEn: string;
  type: 'lookup' | 'master_detail';
}

/** GET /metadata/objects/:apiName and the response of POST / PATCH. */
export interface ObjectDetail extends ObjectSettings {
  id: string;
  apiName: string;
  isCustom: boolean;
  createdAt: string;
  updatedAt: string;
  fields: FieldSummary[];
  /** The default page layout (every object has one). */
  layout: PageLayoutSummary | null;
  /** Relationship fields pointing at this object, by child object and field API name. */
  childRelationships: ChildRelationship[];
}

/** One entry of `details.referencedBy` in a 409 OBJECT_IN_USE error. */
export interface ObjectReference {
  objectApiName: string;
  objectLabelJa: string;
  objectLabelEn: string;
  fieldApiName: string;
  fieldLabelJa: string;
  fieldLabelEn: string;
  /** formula: a formula reads the object's records through a relationship. */
  type: 'lookup' | 'master_detail' | 'roll_up_summary' | 'formula';
}
