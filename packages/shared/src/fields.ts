import { z } from 'zod';
import {
  FIELD_LIMITS,
  FIELD_TYPES,
  type FieldTypeKey,
  fieldTypeKeySchema,
  PICKLIST_FIELD_TYPES,
  safeParseFieldConfig,
} from './field-types';
import { type FieldSummary, normalizeObjectApiName, OBJECT_LIMITS } from './objects';
import { isAuditColumn, type SystemColumn } from './system-fields';

/*
 * Custom field metadata (Setup > Object Manager > Fields & Relationships,
 * New Custom Field wizard), CLAUDE.md §6 and §6.1. Shared by the API
 * (validation) and the web UI (forms).
 *
 * Rules that need the database (related objects exist, master-detail limits,
 * roll-up targets, formula field references) are checked by the API.
 */

export const FIELD_META_LIMITS = {
  labelMaxLength: OBJECT_LIMITS.labelMaxLength,
  descriptionMaxLength: 1_000,
  /** Same as Salesforce. */
  helpTextMaxLength: 510,
  defaultValueMaxLength: 255,
  phoneMaxLength: 40,
  /** Fields in one PUT layout body / permissions in one body. */
  maxListItems: 1_000,
} as const;

/** Error codes the API translates (ja/en); carried in zod issue params. */
type FieldIssueCode =
  | 'FIELD_REQUIRED'
  | 'FIELD_API_NAME_INVALID'
  | 'FIELD_DUPLICATE'
  | 'FIELD_INVALID'
  | 'FIELD_OPTION_NOT_ALLOWED'
  | 'FIELD_LOOKUP_REQUIRED_RESTRICT';

const withCode = (code: FieldIssueCode) => ({ params: { code } });

/**
 * Custom field API names follow the custom object rule: "Amount" and
 * "Amount__c" both become "Amount__c" (letters, digits, single underscores,
 * at most 40 characters before "__c"). Returns null when not allowed.
 */
export function normalizeFieldApiName(input: string): string | null {
  return normalizeObjectApiName(input);
}

// --- Schema parts ----------------------------------------------------------------------

const label = z.string().trim().min(1).max(FIELD_META_LIMITS.labelMaxLength);
/** Empty text means "none". */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));

export const fieldApiNameInputSchema = z.string().transform((value, ctx) => {
  const normalized = normalizeFieldApiName(value);
  if (normalized === null) {
    ctx.addIssue({
      code: 'custom',
      message: 'invalid field API name',
      ...withCode('FIELD_API_NAME_INVALID'),
    });
    return z.NEVER;
  }
  return normalized;
});

const valueText = z.string().trim().min(1).max(FIELD_LIMITS.picklistValueMaxLength);
const valueLabel = z.string().trim().min(1).max(FIELD_LIMITS.picklistValueMaxLength);

/**
 * One picklist value: a plain string (the wizard's "one value per line") or
 * `{ apiName, labelJa?, labelEn? }`. `apiName` is what records store; labels
 * default to it.
 */
const picklistValueSchema = z.union([
  valueText.transform((apiName): { apiName: string; labelJa?: string; labelEn?: string } => ({
    apiName,
  })),
  z.strictObject({
    apiName: valueText,
    labelJa: valueLabel.optional(),
    labelEn: valueLabel.optional(),
  }),
]);

/**
 * The picklist values in display order. Values are unique ignoring case
 * (after trimming), like the database index.
 */
export const picklistValuesSchema = z
  .array(picklistValueSchema)
  .min(1)
  .max(FIELD_LIMITS.picklistMaxValues)
  .superRefine((values, ctx) => {
    const seen = new Set<string>();
    values.forEach((v, index) => {
      const key = v.apiName.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'apiName'],
          message: 'duplicate picklist value',
          ...withCode('FIELD_DUPLICATE'),
        });
      }
      seen.add(key);
    });
  });

export type PicklistValueInput = z.output<typeof picklistValuesSchema>[number];

/** Field-level security of one profile (wizard step 3). Read-only implies visible. */
export const fieldPermissionsSchema = z
  .array(z.strictObject({ profileId: z.uuid(), visible: z.boolean(), readOnly: z.boolean() }))
  .max(FIELD_META_LIMITS.maxListItems)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((r, index) => {
      if (seen.has(r.profileId)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'profileId'],
          message: 'duplicate profile',
          ...withCode('FIELD_DUPLICATE'),
        });
      }
      seen.add(r.profileId);
    });
  });

export type FieldPermissionInput = z.output<typeof fieldPermissionsSchema>[number];

/**
 * The field-level security a profile gets on a field it has no row for yet
 * (a new tenant, a new custom field), and what the wizard's step 3 starts with:
 * admin profiles and Standard User: visible + editable · Read Only: visible +
 * read-only · any other (admin-made) profile: hidden.
 * Computed types (auto number, formula, roll-up) and the audit system fields
 * (CreatedById, …) are read-only for everyone.
 */
export function defaultFieldPermissionFor(
  profile: { apiName: string; isAdmin: boolean },
  type: FieldTypeKey,
  systemColumn: SystemColumn | null = null,
): { visible: boolean; readOnly: boolean } {
  const computed = isComputedField(type, systemColumn);
  if (profile.isAdmin || profile.apiName === 'standard_user') {
    return { visible: true, readOnly: computed };
  }
  if (profile.apiName === 'read_only') return { visible: true, readOnly: true };
  return { visible: false, readOnly: false };
}

/** Nobody can enter a value: a computed type, or an audit system field. */
export function isComputedField(
  type: FieldTypeKey,
  systemColumn: SystemColumn | null | undefined,
): boolean {
  return FIELD_TYPES[type].readOnly || isAuditColumn(systemColumn);
}

/**
 * Applies one change of the wizard's FLS table (step 3) with the same rules
 * as the API: Read-Only implies Visible, unticking Visible unticks Read-Only,
 * and computed types (formula, roll-up, auto number) are always read-only.
 */
export function changeFieldPermission(
  current: { visible: boolean; readOnly: boolean },
  change: { visible?: boolean; readOnly?: boolean },
  type: FieldTypeKey,
  systemColumn: SystemColumn | null = null,
): { visible: boolean; readOnly: boolean } {
  const computed = isComputedField(type, systemColumn);
  let visible = change.visible ?? current.visible;
  let readOnly = change.readOnly ?? current.readOnly;
  if (change.readOnly === true) visible = true;
  if (change.visible === false) readOnly = false;
  if (computed) readOnly = true;
  return { visible, readOnly };
}

const settingsInput = z.record(z.string(), z.unknown());

// --- Rules between options (no database needed) ----------------------------------------

export interface FieldIssue {
  path: string;
  code: FieldIssueCode;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const NUMBER = /^-?(\d+)(?:\.(\d+))?$/;

function validDate(value: string): boolean {
  const m = DATE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().startsWith(value);
}

/**
 * Whether a default value fits the field type and its settings (literal
 * values only; formula defaults may come later). Returns false when invalid.
 */
export function isValidDefaultValue(
  type: FieldTypeKey,
  value: string,
  settings: Record<string, unknown>,
): boolean {
  const num = (key: string, fallback: number) =>
    typeof settings[key] === 'number' ? settings[key] : fallback;
  switch (type) {
    case 'number':
    case 'currency':
    case 'percent': {
      const m = NUMBER.exec(value);
      if (!m) return false;
      const decimals = num('decimal_places', 0);
      const intDigits = num('length', FIELD_LIMITS.numberMaxDigits);
      return (
        (m[1] ?? '').replace(/^0+(?=\d)/, '').length <= intDigits && (m[2] ?? '').length <= decimals
      );
    }
    case 'date':
      return validDate(value);
    case 'datetime':
      return (
        DATETIME.test(value) && validDate(value.slice(0, 10)) && !Number.isNaN(Date.parse(value))
      );
    case 'time':
      return TIME.test(value);
    case 'email':
      return z.email().safeParse(value).success;
    case 'url':
      return /^https?:\/\/[^\s/?#]+[^\s]*$/i.test(value);
    case 'phone':
      return value.length <= FIELD_META_LIMITS.phoneMaxLength;
    case 'text':
    case 'long_text_area':
      return value.length <= num('length', FIELD_LIMITS.textMaxLength);
    case 'text_area':
      return value.length <= FIELD_LIMITS.textAreaMaxLength;
    default:
      return false;
  }
}

/**
 * Rules between a field's type and its common options, checked on create and
 * on the merged result of an update:
 * - `required` only where the type offers it; always true for master-detail;
 * - a default value only where the type offers one, and it must fit the type;
 * - picklist values only (and, on create, always) for picklist types;
 * - a required lookup must restrict the delete of the related record.
 */
export function fieldOptionIssues(f: {
  type: FieldTypeKey;
  required: boolean | undefined;
  defaultValue: string | null | undefined;
  settings: Record<string, unknown>;
  picklistValues: unknown[] | undefined;
  /** true on create: picklist types need their values. */
  picklistValuesRequired: boolean;
}): FieldIssue[] {
  const def = FIELD_TYPES[f.type];
  const options: readonly string[] = def.options;
  const issues: FieldIssue[] = [];

  if (f.required === true && !def.alwaysRequired && !options.includes('required')) {
    issues.push({ path: 'required', code: 'FIELD_OPTION_NOT_ALLOWED' });
  }
  if (f.required === false && def.alwaysRequired) {
    issues.push({ path: 'required', code: 'FIELD_OPTION_NOT_ALLOWED' });
  }
  if (f.defaultValue != null) {
    if (!options.includes('default_value')) {
      issues.push({ path: 'defaultValue', code: 'FIELD_OPTION_NOT_ALLOWED' });
    } else if (!isValidDefaultValue(f.type, f.defaultValue, f.settings)) {
      issues.push({ path: 'defaultValue', code: 'FIELD_INVALID' });
    }
  }
  const isPicklist = PICKLIST_FIELD_TYPES.includes(f.type);
  if (isPicklist && f.picklistValuesRequired && !f.picklistValues?.length) {
    issues.push({ path: 'picklistValues', code: 'FIELD_REQUIRED' });
  }
  if (!isPicklist && f.picklistValues !== undefined) {
    issues.push({ path: 'picklistValues', code: 'FIELD_OPTION_NOT_ALLOWED' });
  }
  issues.push(...lookupOnDeleteIssues(f));
  return issues;
}

/**
 * A required lookup can never be cleared, so deleting the related record
 * must be refused: on_delete must be `restrict` (Salesforce offers only
 * "Don't allow deletion" then). `required` is the field's resulting value.
 */
export function lookupOnDeleteIssues(f: {
  type: FieldTypeKey;
  required: boolean | undefined;
  settings: Record<string, unknown>;
}): FieldIssue[] {
  return f.type === 'lookup' && f.required === true && f.settings.on_delete !== 'restrict'
    ? [{ path: 'settings.on_delete', code: 'FIELD_LOOKUP_REQUIRED_RESTRICT' }]
    : [];
}

// --- Request bodies --------------------------------------------------------------------

/**
 * Body of POST /metadata/objects/:apiName/fields (the 4 wizard steps at once).
 * `settings` holds the type-specific options (snake_case, see the field type
 * registry) and is validated and completed with the registry's defaults.
 * `fieldPermissions` lists the profiles to set explicitly; the others get the
 * default field-level security. `addToLayout` adds the field to the default
 * page layout.
 */
export const createFieldSchema = z
  .strictObject({
    type: fieldTypeKeySchema,
    apiName: fieldApiNameInputSchema,
    labelJa: label,
    labelEn: label,
    description: optionalText(FIELD_META_LIMITS.descriptionMaxLength).optional().default(null),
    helpText: optionalText(FIELD_META_LIMITS.helpTextMaxLength).optional().default(null),
    /** Omitted: false (always true for master-detail). */
    required: z.boolean().optional(),
    defaultValue: optionalText(FIELD_META_LIMITS.defaultValueMaxLength).optional().default(null),
    trackHistory: z.boolean().optional().default(false),
    settings: settingsInput.optional().default({}),
    picklistValues: picklistValuesSchema.optional(),
    fieldPermissions: fieldPermissionsSchema.optional(),
    addToLayout: z.boolean().optional().default(true),
  })
  .transform((value, ctx) => {
    const parsed = safeParseFieldConfig(value.type, value.settings);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ ...issue, path: ['settings', ...issue.path] } as never);
      }
      return z.NEVER;
    }
    const settings = parsed.data as Record<string, unknown>;
    const issues = fieldOptionIssues({
      type: value.type,
      required: value.required,
      defaultValue: value.defaultValue,
      settings,
      picklistValues: value.picklistValues,
      picklistValuesRequired: true,
    });
    for (const issue of issues) {
      ctx.addIssue({
        code: 'custom',
        path: [issue.path],
        message: issue.code,
        ...withCode(issue.code),
      });
    }
    if (issues.length > 0) return z.NEVER;
    const required = FIELD_TYPES[value.type].alwaysRequired || value.required === true;
    return { ...value, required, settings };
  });

/**
 * Body of PATCH /metadata/objects/:apiName/fields/:fieldApiName: only what is
 * sent changes. `type` and `apiName` are accepted only to report
 * FIELD_NOT_EDITABLE (they never change). `settings` is merged with the
 * field's current settings and validated again by the API. `picklistValues`
 * is the full new list of active values: values left out become inactive
 * (never deleted), and a value added again is reactivated.
 */
export const updateFieldSchema = z.strictObject({
  type: z.unknown().optional(),
  apiName: z.unknown().optional(),
  labelJa: label.optional(),
  labelEn: label.optional(),
  description: optionalText(FIELD_META_LIMITS.descriptionMaxLength).optional(),
  helpText: optionalText(FIELD_META_LIMITS.helpTextMaxLength).optional(),
  required: z.boolean().optional(),
  defaultValue: optionalText(FIELD_META_LIMITS.defaultValueMaxLength).optional(),
  trackHistory: z.boolean().optional(),
  settings: settingsInput.optional(),
  picklistValues: picklistValuesSchema.optional(),
  fieldPermissions: fieldPermissionsSchema.optional(),
  inLayout: z.boolean().optional(),
});

/** The PATCH keys that may change on a standard field (or a record-name field). */
export const STANDARD_FIELD_EDITABLE_KEYS = [
  'labelJa',
  'labelEn',
  'description',
  'helpText',
  'trackHistory',
  'fieldPermissions',
  'inLayout',
] as const;

/**
 * Body of PUT /metadata/objects/:apiName/layout: the API names of the fields
 * shown on the default page layout, in display order. Fields left out are
 * hidden. Required fields (the record name, master-detail, …) must be listed.
 */
export const updateLayoutSchema = z.strictObject({
  fields: z.array(z.string().min(1).max(100)).max(FIELD_META_LIMITS.maxListItems),
});

export type CreateFieldRequest = z.input<typeof createFieldSchema>;
export type CreateFieldInput = z.output<typeof createFieldSchema>;
export type UpdateFieldRequest = z.input<typeof updateFieldSchema>;
export type UpdateFieldInput = z.output<typeof updateFieldSchema>;
export type UpdateLayoutRequest = z.input<typeof updateLayoutSchema>;
export type UpdateLayoutInput = z.output<typeof updateLayoutSchema>;

// --- Responses -------------------------------------------------------------------------

export interface FieldPermissionSummary {
  profileId: string;
  profileApiName: string;
  profileLabelJa: string;
  profileLabelEn: string;
  isAdmin: boolean;
  visible: boolean;
  readOnly: boolean;
}

/** GET / POST / PATCH of one field. */
export interface FieldDetail extends FieldSummary {
  objectApiName: string;
  /** One entry per profile of the tenant. */
  fieldPermissions: FieldPermissionSummary[];
}

/** Why a field cannot be deleted (one entry of `details.referencedBy` in 409 FIELD_IN_USE). */
export type FieldReferenceReason =
  /** A formula field uses it. */
  | 'formula'
  /** A roll-up summary aggregates it (field_to_aggregate). */
  | 'roll_up_field'
  /** A roll-up summary on the master needs this master-detail relationship. */
  | 'roll_up_relationship';

export interface FieldReference {
  objectApiName: string;
  objectLabelJa: string;
  objectLabelEn: string;
  fieldApiName: string;
  fieldLabelJa: string;
  fieldLabelEn: string;
  type: FieldTypeKey;
  reason: FieldReferenceReason;
}
