import {
  canTrackHistory,
  changeFieldPermission,
  createFieldSchema,
  type CreateFieldRequest,
  defaultFieldPermissionFor,
  FIELD_TYPE_KEYS,
  FIELD_TYPES,
  type FieldDetail,
  type FieldOption,
  type FieldPermissionInput,
  type FieldReference,
  type FieldSummary,
  type FieldTypeKey,
  FORMULA_RETURN_TYPES,
  formatAutoNumber,
  NUMERIC_FIELD_TYPES,
  type ObjectDetail,
  PICKLIST_FIELD_TYPES,
  type ProfileSummary,
  ROLL_UP_FUNCTIONS,
  safeParseFieldConfig,
  STANDARD_FIELD_EDITABLE_KEYS,
  updateFieldSchema,
  type UpdateFieldRequest,
  type SystemColumn,
} from '@novacrm/shared';
import { SETUP_OBJECTS_PATH } from './auth-paths';
import { apiNameBase, suggestApiName } from './object-form';

/*
 * New Custom Field wizard and Edit field page (Setup > Object Manager >
 * Fields & Relationships): the form state, which types can be chosen, how the
 * form maps to the API bodies, and the client-side checks (the same zod
 * schemas as the API). Kept free of React so it can be unit tested.
 */

export type FormulaReturnTypeKey = (typeof FORMULA_RETURN_TYPES)[number];
export type RollUpFunction = (typeof ROLL_UP_FUNCTIONS)[number];

/** A master-detail child with its fields (roll-up summary: Field to Aggregate). */
export type RollUpChild = Pick<ObjectDetail, 'id' | 'apiName' | 'labelJa' | 'labelEn' | 'fields'>;

/** One row of the field-level security table (step 3). */
export interface FieldPermissionRow {
  profileId: string;
  labelJa: string;
  labelEn: string;
  isAdmin: boolean;
  visible: boolean;
  readOnly: boolean;
}

/**
 * What the wizard holds. Numbers are kept as typed text until they are sent.
 * Keys of type settings are the camelCase form of the setting
 * (`decimal_places` → `decimalPlaces`), so API error paths map back to them.
 */
export interface FieldFormValues {
  type: FieldTypeKey;
  labelJa: string;
  labelEn: string;
  /** Without the `__c` suffix (shown next to the input). */
  apiName: string;
  description: string;
  helpText: string;
  required: boolean;
  defaultValue: string;
  trackHistory: boolean;
  // Column settings
  length: string;
  decimalPlaces: string;
  visibleLines: string;
  unique: boolean;
  caseSensitive: boolean;
  externalId: boolean;
  // Checkbox
  defaultChecked: boolean;
  // Picklists: one value per line
  picklistValues: string;
  restricted: boolean;
  sortAlphabetically: boolean;
  firstValueDefault: boolean;
  // Auto number
  displayFormat: string;
  startingNumber: string;
  generateForExisting: boolean;
  // Formula
  returnType: FormulaReturnTypeKey;
  formula: string;
  blankHandling: 'zero' | 'blank';
  // Lookup / master-detail
  relatedObjectId: string;
  relatedListLabelJa: string;
  relatedListLabelEn: string;
  onDelete: 'clear' | 'restrict';
  sharing: 'read_only' | 'read_write';
  allowReparenting: boolean;
  // Roll-up summary: the detail's master-detail field (and so the detail object)
  summarizedObjectId: string;
  relationshipFieldId: string;
  function: RollUpFunction;
  fieldToAggregate: string;
  // Encrypted text
  maskType: 'all' | 'last_four' | 'credit_card';
  maskChar: '*' | 'X';
  // Geolocation
  notation: 'decimal' | 'dms';
  // Steps 3 and 4
  fieldPermissions: FieldPermissionRow[];
  addToLayout: boolean;
}

export type FieldFormKey = keyof FieldFormValues;

/** The wizard steps: 1 type · 2 details · 3 field-level security · 4 page layout. */
export const WIZARD_STEPS = [1, 2, 3, 4] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export const DEFAULT_FIELD_AUTO_NUMBER_FORMAT = 'A-{0000}';

/** Operators offered as buttons next to the formula editor. */
export const FORMULA_OPERATORS = [
  '+',
  '-',
  '*',
  '/',
  '&',
  '=',
  '<>',
  '<',
  '>',
  '<=',
  '>=',
  '&&',
  '||',
  '(',
  ')',
] as const;

const NUMERIC_RETURN_TYPES: readonly string[] = ['currency', 'number', 'percent'];

// --- Step 1: which types can be chosen ---------------------------------------------------

/** Message keys (FieldWizard.disabled.*) explaining why a type cannot be chosen. */
export type TypeDisabledReason =
  'externalLookup' | 'rollUpNoChild' | 'masterDetailCustomOnly' | 'masterDetailLimit';

/** Salesforce: at most 2 master-detail relationships per object (the API checks it too). */
export const MAX_MASTER_DETAIL_PER_OBJECT = 2;

/** The master-detail children of the object (what a roll-up summary can summarize). */
export function masterDetailChildren(object: ObjectDetail) {
  const seen = new Set<string>();
  return object.childRelationships.filter((r) => {
    if (r.type !== 'master_detail' || seen.has(r.objectId)) return false;
    seen.add(r.objectId);
    return true;
  });
}

/** A master-detail field of a child object that a roll-up summary can summarize through. */
export interface RollUpRelationship {
  /** The master-detail field (relationship_field_id). */
  fieldId: string;
  /** The detail object (summarized_object_id). */
  objectId: string;
  objectLabelJa: string;
  objectLabelEn: string;
  fieldLabelJa: string;
  fieldLabelEn: string;
}

/** Every master-detail field pointing at the object (one per field, not per child object). */
export function rollUpRelationships(object: ObjectDetail): RollUpRelationship[] {
  return object.childRelationships
    .filter((r) => r.type === 'master_detail')
    .map((r) => ({
      fieldId: r.fieldId,
      objectId: r.objectId,
      objectLabelJa: r.objectLabelJa,
      objectLabelEn: r.objectLabelEn,
      fieldLabelJa: r.fieldLabelJa,
      fieldLabelEn: r.fieldLabelEn,
    }));
}

/** "Object — Master-detail field" (集計対象オブジェクト options). */
export function rollUpRelationshipLabel(r: RollUpRelationship, locale: string): string {
  return locale === 'en'
    ? `${r.objectLabelEn} — ${r.fieldLabelEn}`
    : `${r.objectLabelJa} — ${r.fieldLabelJa}`;
}

/**
 * Chooses the roll-up's master-detail field: also sets the summarized object
 * and clears the field to aggregate when the object changes. An unknown id
 * clears the choice.
 */
export function selectRollUpRelationship(
  f: FieldFormValues,
  object: ObjectDetail,
  fieldId: string,
): FieldFormValues {
  const chosen = rollUpRelationships(object).find((r) => r.fieldId === fieldId);
  const summarizedObjectId = chosen?.objectId ?? '';
  return {
    ...f,
    relationshipFieldId: chosen?.fieldId ?? '',
    summarizedObjectId,
    fieldToAggregate: summarizedObjectId === f.summarizedObjectId ? f.fieldToAggregate : '',
  };
}

/** A new roll-up whose object has exactly one master-detail child field: chosen automatically. */
export function withDefaultRollUpRelationship(
  f: FieldFormValues,
  object: ObjectDetail,
): FieldFormValues {
  if (f.type !== 'roll_up_summary' || f.relationshipFieldId !== '') return f;
  const relationships = rollUpRelationships(object);
  return relationships.length === 1
    ? selectRollUpRelationship(f, object, relationships[0]!.fieldId)
    : f;
}

/** Whether a field type can be added to the object; the reason when it cannot. */
export function fieldTypeAvailability(
  type: FieldTypeKey,
  object: ObjectDetail,
): { disabled: false } | { disabled: true; reason: TypeDisabledReason } {
  if (type === 'external_lookup' || FIELD_TYPES[type].disabled) {
    return { disabled: true, reason: 'externalLookup' };
  }
  if (type === 'roll_up_summary' && masterDetailChildren(object).length === 0) {
    return { disabled: true, reason: 'rollUpNoChild' };
  }
  if (type === 'master_detail') {
    if (!object.isCustom) return { disabled: true, reason: 'masterDetailCustomOnly' };
    const count = object.fields.filter((f) => f.type === 'master_detail').length;
    if (count >= MAX_MASTER_DETAIL_PER_OBJECT)
      return { disabled: true, reason: 'masterDetailLimit' };
  }
  return { disabled: false };
}

/** The 24 types in the order of the type list (Salesforce groups computed and relationship types first). */
export const WIZARD_TYPE_ORDER: readonly FieldTypeKey[] = FIELD_TYPE_KEYS;

// --- Form values ---------------------------------------------------------------------------

/** Type defaults of the registry (length, decimals, …) as form text. */
function typeDefaults(type: FieldTypeKey): Partial<FieldFormValues> {
  const parsed = safeParseFieldConfig(type, {});
  const s = (parsed.success ? parsed.data : {}) as Record<string, unknown>;
  const text = (v: unknown, fallback = '') => (typeof v === 'number' ? String(v) : fallback);
  return {
    length: text(s.length),
    decimalPlaces: text(s.decimal_places, type === 'geolocation' ? '6' : ''),
    visibleLines: text(s.visible_lines),
  };
}

/** FLS rows a new field of `type` starts with (the API's defaults). */
export function defaultPermissionRows(
  profiles: readonly ProfileSummary[],
  type: FieldTypeKey,
): FieldPermissionRow[] {
  return profiles.map((p) => ({
    profileId: p.id,
    labelJa: p.labelJa,
    labelEn: p.labelEn,
    isAdmin: p.isAdmin,
    // Computed types show Read-Only ticked for every profile (hidden ones too).
    ...changeFieldPermission(
      defaultFieldPermissionFor({ apiName: p.apiName, isAdmin: p.isAdmin }, type),
      {},
      type,
    ),
  }));
}

/** An empty New Custom Field form (Text, Salesforce defaults). */
export function emptyFieldForm(profiles: readonly ProfileSummary[]): FieldFormValues {
  const base: FieldFormValues = {
    type: 'text',
    labelJa: '',
    labelEn: '',
    apiName: '',
    description: '',
    helpText: '',
    required: false,
    defaultValue: '',
    trackHistory: false,
    length: '',
    decimalPlaces: '',
    visibleLines: '',
    unique: false,
    caseSensitive: false,
    externalId: false,
    defaultChecked: false,
    picklistValues: '',
    restricted: true,
    sortAlphabetically: false,
    firstValueDefault: false,
    displayFormat: DEFAULT_FIELD_AUTO_NUMBER_FORMAT,
    startingNumber: '1',
    generateForExisting: false,
    returnType: 'number',
    formula: '',
    blankHandling: 'zero',
    relatedObjectId: '',
    relatedListLabelJa: '',
    relatedListLabelEn: '',
    onDelete: 'clear',
    sharing: 'read_write',
    allowReparenting: false,
    summarizedObjectId: '',
    relationshipFieldId: '',
    function: 'COUNT',
    fieldToAggregate: '',
    maskType: 'all',
    maskChar: '*',
    notation: 'decimal',
    fieldPermissions: defaultPermissionRows(profiles, 'text'),
    addToLayout: true,
  };
  return { ...base, ...typeDefaults('text') };
}

/**
 * Changes the type (step 1): type defaults (length, decimals, visible lines)
 * and the default field-level security of the new type. Labels, API name,
 * description and help text are kept.
 */
export function withType(
  form: FieldFormValues,
  type: FieldTypeKey,
  profiles: readonly ProfileSummary[],
): FieldFormValues {
  if (type === form.type) return form;
  const def = FIELD_TYPES[type];
  const options: readonly string[] = def.options;
  return {
    ...form,
    ...typeDefaults(type),
    type,
    required: def.alwaysRequired,
    defaultValue: '',
    unique: false,
    caseSensitive: false,
    externalId: false,
    trackHistory: def.readOnly ? false : form.trackHistory,
    fieldPermissions: defaultPermissionRows(profiles, type),
    addToLayout: def.alwaysRequired || !options.includes('required') ? true : form.addToLayout,
  };
}

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const bool = (v: unknown, fallback = false) => (typeof v === 'boolean' ? v : fallback);
const numText = (v: unknown) => (typeof v === 'number' ? String(v) : '');

/** The form for editing an existing field (opens at step 2, type locked). */
export function fieldFormFromDetail(field: FieldDetail): FieldFormValues {
  const c = field.config;
  const empty = emptyFieldForm([]);
  return {
    ...empty,
    type: field.type,
    labelJa: field.labelJa,
    labelEn: field.labelEn,
    apiName: apiNameBase(field.apiName),
    description: field.description ?? '',
    helpText: field.helpText ?? '',
    required: field.required,
    defaultValue: field.defaultValue ?? '',
    trackHistory: field.trackHistory,
    length: numText(field.length),
    decimalPlaces: numText(field.decimalPlaces ?? c.decimal_places),
    visibleLines: numText(field.visibleLines),
    unique: field.unique,
    caseSensitive: field.caseSensitive,
    externalId: field.externalId,
    defaultChecked: bool(c.default_checked),
    picklistValues: field.picklistValues
      .filter((v) => v.isActive)
      .map((v) => v.apiName)
      .join('\n'),
    restricted: bool(c.restricted, true),
    sortAlphabetically: bool(c.sort_alphabetically),
    firstValueDefault: bool(c.first_value_default),
    displayFormat: str(c.display_format, DEFAULT_FIELD_AUTO_NUMBER_FORMAT),
    startingNumber: typeof c.starting_number === 'number' ? String(c.starting_number) : '1',
    generateForExisting: bool(c.generate_for_existing),
    returnType: (FORMULA_RETURN_TYPES as readonly string[]).includes(str(c.return_type))
      ? (c.return_type as FormulaReturnTypeKey)
      : 'number',
    formula: str(c.formula),
    blankHandling: c.blank_handling === 'blank' ? 'blank' : 'zero',
    relatedObjectId: str(c.related_object_id),
    relatedListLabelJa: str(c.related_list_label_ja),
    relatedListLabelEn: str(c.related_list_label_en),
    onDelete: c.on_delete === 'restrict' ? 'restrict' : 'clear',
    sharing: c.sharing === 'read_only' ? 'read_only' : 'read_write',
    allowReparenting: bool(c.allow_reparenting),
    summarizedObjectId: str(c.summarized_object_id),
    relationshipFieldId: str(c.relationship_field_id),
    function: (ROLL_UP_FUNCTIONS as readonly string[]).includes(str(c.function))
      ? (c.function as RollUpFunction)
      : 'COUNT',
    fieldToAggregate: str(c.field_to_aggregate),
    maskType: c.mask_type === 'last_four' || c.mask_type === 'credit_card' ? c.mask_type : 'all',
    maskChar: c.mask_char === 'X' ? 'X' : '*',
    notation: c.notation === 'dms' ? 'dms' : 'decimal',
    fieldPermissions: field.fieldPermissions.map((p) => ({
      profileId: p.profileId,
      labelJa: p.profileLabelJa,
      labelEn: p.profileLabelEn,
      isAdmin: p.isAdmin,
      visible: p.visible,
      readOnly: p.readOnly,
    })),
    addToLayout: field.inLayout,
  };
}

/**
 * Suggests a field name from the English label ("Annual Revenue" →
 * "Annual_Revenue"). No English label → '' (the admin types the name).
 */
export function suggestFieldApiName(labelEn: string): string {
  return labelEn.trim() === '' ? '' : suggestApiName(labelEn);
}

// --- Which inputs a type shows ---------------------------------------------------------------

/** Whether the type's step 2 offers the option (registry `options`). */
export function hasOption(type: FieldTypeKey, option: FieldOption): boolean {
  return (FIELD_TYPES[type].options as readonly string[]).includes(option);
}

/** Track history is offered for values people enter (not computed ones, nor CreatedById, …). */
export function offersTrackHistory(
  type: FieldTypeKey,
  systemColumn: SystemColumn | null = null,
): boolean {
  return canTrackHistory(type, systemColumn);
}

/** Formula decimal places only for numeric return types. */
export function formulaHasDecimals(returnType: string): boolean {
  return NUMERIC_RETURN_TYPES.includes(returnType);
}

/** Whether the field must be on the page layout (required or always required). */
export function mustBeInLayout(f: FieldFormValues): boolean {
  return FIELD_TYPES[f.type].alwaysRequired || (hasOption(f.type, 'required') && f.required);
}

// --- Form → API ----------------------------------------------------------------------------

/** Whole number text → number; anything else (blank too) → NaN (refused by the schema). */
function toInteger(text: string): number {
  return /^\s*-?\d+\s*$/.test(text) ? Number(text) : Number.NaN;
}

const snakeToCamel = (key: string) => key.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());

/** The settings body (snake_case) for the form's type: only the keys the type's schema allows. */
export function toSettings(f: FieldFormValues): Record<string, unknown> {
  const candidate: Record<string, unknown> = {
    length: toInteger(f.length),
    decimal_places: toInteger(f.decimalPlaces),
    visible_lines: toInteger(f.visibleLines),
    unique: f.unique,
    case_sensitive: f.unique && f.caseSensitive,
    external_id: f.externalId,
    default_checked: f.defaultChecked,
    restricted: f.restricted,
    sort_alphabetically: f.sortAlphabetically,
    first_value_default: f.firstValueDefault,
    display_format: f.displayFormat.trim(),
    starting_number: toInteger(f.startingNumber),
    generate_for_existing: f.generateForExisting,
    return_type: f.returnType,
    formula: f.formula,
    blank_handling: f.blankHandling,
    related_object_id: f.relatedObjectId || undefined,
    related_list_label_ja: f.relatedListLabelJa.trim() || undefined,
    related_list_label_en: f.relatedListLabelEn.trim() || undefined,
    on_delete: f.onDelete,
    sharing: f.sharing,
    allow_reparenting: f.allowReparenting,
    summarized_object_id: f.summarizedObjectId || undefined,
    relationship_field_id: f.relationshipFieldId || undefined,
    function: f.function,
    field_to_aggregate: f.function === 'COUNT' ? undefined : f.fieldToAggregate || undefined,
    mask_type: f.maskType,
    mask_char: f.maskChar,
    notation: f.notation,
  };
  if (f.type === 'formula') {
    // Optional for numeric return types (blank = default), not allowed for the others.
    candidate.decimal_places =
      formulaHasDecimals(f.returnType) && f.decimalPlaces.trim() !== ''
        ? toInteger(f.decimalPlaces)
        : undefined;
  }
  const settings: Record<string, unknown> = {};
  for (const option of FIELD_TYPES[f.type].options) {
    if (option in candidate && candidate[option] !== undefined) {
      settings[option] = candidate[option];
    }
  }
  return settings;
}

/** Picklist lines → values (blank lines dropped, each line trimmed). */
export function picklistLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function permissionBody(f: FieldFormValues): FieldPermissionInput[] {
  return f.fieldPermissions.map((p) => ({
    profileId: p.profileId,
    visible: p.visible,
    // The API reads Read-Only as "visible too"; a hidden profile sends false
    // (computed types are stored read-only by the API anyway).
    readOnly: p.visible && p.readOnly,
  }));
}

/** Body of POST /metadata/objects/:apiName/fields. */
export function toCreateFieldBody(f: FieldFormValues): CreateFieldRequest {
  const isPicklist = PICKLIST_FIELD_TYPES.includes(f.type);
  return {
    type: f.type,
    apiName: f.apiName.trim(),
    labelJa: f.labelJa,
    labelEn: f.labelEn,
    description: f.description,
    helpText: f.helpText,
    ...(hasOption(f.type, 'required') || FIELD_TYPES[f.type].alwaysRequired
      ? { required: FIELD_TYPES[f.type].alwaysRequired || f.required }
      : {}),
    ...(hasOption(f.type, 'default_value') ? { defaultValue: f.defaultValue } : {}),
    trackHistory: offersTrackHistory(f.type) && f.trackHistory,
    settings: toSettings(f),
    ...(isPicklist ? { picklistValues: picklistLines(f.picklistValues) } : {}),
    fieldPermissions: permissionBody(f),
    addToLayout: mustBeInLayout(f) || f.addToLayout,
  };
}

/**
 * Body of PATCH /metadata/objects/:apiName/fields/:fieldApiName. A standard
 * field (or the record-name field) sends only what admins may change there.
 */
export function toUpdateFieldBody(f: FieldFormValues, current: FieldDetail): UpdateFieldRequest {
  const create = toCreateFieldBody(f);
  const body: Record<string, unknown> = {
    labelJa: create.labelJa,
    labelEn: create.labelEn,
    description: create.description,
    helpText: create.helpText,
    trackHistory: create.trackHistory,
    fieldPermissions: create.fieldPermissions,
    inLayout: current.isNameField || create.addToLayout,
  };
  if (!current.isCustom) {
    const editable: readonly string[] = STANDARD_FIELD_EDITABLE_KEYS;
    return Object.fromEntries(
      Object.entries(body).filter(([k]) => editable.includes(k)),
    ) as UpdateFieldRequest;
  }
  if (create.required !== undefined) body.required = create.required;
  if (create.defaultValue !== undefined) body.defaultValue = create.defaultValue;
  body.settings = create.settings;
  if (create.picklistValues !== undefined) body.picklistValues = create.picklistValues;
  return body as UpdateFieldRequest;
}

// --- Checks ----------------------------------------------------------------------------------

/** Message keys (FieldWizard.errors.*) shown under an input. */
export type FieldFormError =
  | 'required'
  | 'tooLong'
  | 'apiNameInvalid'
  | 'wholeNumber'
  | 'outOfRange'
  | 'digitsTooMany'
  | 'autoNumberFormatInvalid'
  | 'duplicateValue'
  | 'defaultValueInvalid'
  | 'lookupRequiredRestrict'
  | 'invalid';

const CODE_TO_ERROR: Record<string, FieldFormError> = {
  FIELD_REQUIRED: 'required',
  FIELD_LOOKUP_REQUIRED_RESTRICT: 'lookupRequiredRestrict',
  FIELD_API_NAME_INVALID: 'apiNameInvalid',
  FIELD_INVALID_AUTO_NUMBER_FORMAT: 'autoNumberFormatInvalid',
  FIELD_DUPLICATE: 'duplicateValue',
  FIELD_INVALID: 'defaultValueInvalid',
};

/**
 * The form input an API / zod path belongs to: "settings.decimal_places" →
 * decimalPlaces, "picklistValues.2.apiName" → picklistValues,
 * "fieldPermissions.0.profileId" → fieldPermissions, "inLayout" → addToLayout.
 * null when the path is not an input of the form.
 */
export function formKeyOfPath(path: string): FieldFormKey | null {
  const parts = path.split('.');
  let key = parts[0] ?? '';
  if (key === 'settings') key = snakeToCamel(parts[1] ?? '');
  if (key === 'inLayout') key = 'addToLayout';
  // The roll-up's object is chosen with its master-detail field (one input).
  if (key === 'summarizedObjectId') key = 'relationshipFieldId';
  if (key === 'type') return null;
  return key in emptyFieldForm([]) ? (key as FieldFormKey) : null;
}

/** The step that holds an input (errors from the API move the wizard there). */
export function stepOfKey(key: FieldFormKey): WizardStep {
  if (key === 'fieldPermissions') return 3;
  if (key === 'addToLayout') return 4;
  return 2;
}

type Issue = {
  code: string;
  path: PropertyKey[];
  expected?: string;
  origin?: string;
  params?: { code?: string };
};

function errorOfIssue(issue: Issue): FieldFormError {
  const code = issue.params?.code;
  if (code && CODE_TO_ERROR[code]) return CODE_TO_ERROR[code];
  const last = String(issue.path[issue.path.length - 1] ?? '');
  if (issue.code === 'invalid_type') {
    // Number inputs always send a number (NaN when not a whole number).
    return issue.expected === 'number' ? 'wholeNumber' : 'required';
  }
  if (issue.code === 'too_small' || issue.code === 'too_big') {
    if (issue.origin === 'number') return 'outOfRange';
    return issue.code === 'too_small' ? 'required' : 'tooLong';
  }
  if (issue.code === 'custom' && last === 'decimal_places') return 'digitsTooMany';
  if (issue.code === 'custom' && last === 'field_to_aggregate') return 'required';
  return 'invalid';
}

/**
 * Checks step 2 with the same zod schemas as the API (createFieldSchema runs
 * the type's config schema of the shared registry, the option rules and the
 * API name rule), so the browser shows the errors before Next / Save.
 * Returns the first error of each input; empty when the step is valid.
 * Rules that need the database (related object, formula references,
 * master-detail limits) are checked by the API on save.
 */
export function validateFieldForm(
  f: FieldFormValues,
  current: FieldDetail | null,
): Partial<Record<FieldFormKey, FieldFormError>> {
  const errors: Partial<Record<FieldFormKey, FieldFormError>> = {};
  const add = (key: FieldFormKey | null, error: FieldFormError) => {
    if (key && !(key in errors)) errors[key] = error;
  };

  const parsed =
    current !== null && !current.isCustom
      ? updateFieldSchema.safeParse(toUpdateFieldBody(f, current))
      : createFieldSchema.safeParse({
          ...toCreateFieldBody(f),
          // Editing: the stored name (always valid) is not part of the change.
          ...(current ? { apiName: current.apiName } : {}),
        });
  if (!parsed.success) {
    for (const issue of parsed.error.issues as Issue[]) {
      add(formKeyOfPath(issue.path.map(String).join('.')), errorOfIssue(issue));
    }
  }
  return errors;
}

/**
 * Whether a lookup may clear its value when the related record is deleted:
 * not when it is required (the API refuses it; only "restrict" is offered).
 */
export function lookupClearAllowed(f: Pick<FieldFormValues, 'type' | 'required'>): boolean {
  return !(f.type === 'lookup' && f.required);
}

/** "Preview: A-0001" of the auto number settings, or null when invalid. */
export function fieldAutoNumberPreview(f: FieldFormValues, now: Date = new Date()): string | null {
  return formatAutoNumber(f.displayFormat.trim(), toInteger(f.startingNumber), now);
}

/** Changes one profile's FLS with the shared rules (read-only implies visible, …). */
export function setPermission(
  f: FieldFormValues,
  profileId: string,
  change: { visible?: boolean; readOnly?: boolean },
  systemColumn: SystemColumn | null = null,
): FieldFormValues {
  return {
    ...f,
    fieldPermissions: f.fieldPermissions.map((p) =>
      p.profileId === profileId
        ? { ...p, ...changeFieldPermission(p, change, f.type, systemColumn) }
        : p,
    ),
  };
}

// --- Formula editor --------------------------------------------------------------------------

/**
 * Inserts `token` into `text` at the selection [start, end) (replacing the
 * selected text) and returns the new text and the cursor position after the
 * inserted token. Out-of-range positions are clamped (end of text when the
 * editor was never focused).
 */
export function insertAtCursor(
  text: string,
  start: number | null | undefined,
  end: number | null | undefined,
  token: string,
): { text: string; cursor: number } {
  const from = Math.min(Math.max(start ?? text.length, 0), text.length);
  const to = Math.min(Math.max(end ?? from, from), text.length);
  return { text: text.slice(0, from) + token + text.slice(to), cursor: from + token.length };
}

/** What insertIntoEditor() reads from the formula textarea. */
export type CaretSource = Pick<HTMLTextAreaElement, 'selectionStart' | 'selectionEnd'>;

/**
 * Inserts `token` at the editor's current caret, read from the element when
 * the button is clicked (never a position remembered earlier, which may be
 * stale), replacing the selected text. `editor` null (not mounted yet) →
 * end of text.
 */
export function insertIntoEditor(
  editor: CaretSource | null,
  text: string,
  token: string,
): { text: string; cursor: number } {
  return insertAtCursor(text, editor?.selectionStart, editor?.selectionEnd, token);
}

/** Operators are inserted with spaces around them; brackets as they are. */
export function operatorToken(op: string): string {
  return op === '(' || op === ')' ? op : ` ${op} `;
}

/** Fields a formula may insert (Insert Field): every field of the object but the one being edited. */
export function insertableFields(object: ObjectDetail, editing: string | null): FieldSummary[] {
  return [...object.fields]
    .filter((f) => f.apiName !== editing)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.apiName.localeCompare(b.apiName));
}

/** Fields of a master-detail child that SUM / MIN / MAX can aggregate. */
export function aggregatableFields(fields: readonly FieldSummary[]): FieldSummary[] {
  return fields.filter((f) => NUMERIC_FIELD_TYPES.includes(f.type));
}

/** Whether the form differs from where it started (unsaved changes). */
export function isFieldFormChanged(initial: FieldFormValues, current: FieldFormValues): boolean {
  return JSON.stringify(initial) !== JSON.stringify(current);
}

/** `details.referencedBy` of a 409 FIELD_IN_USE error, read defensively. */
export function fieldReferencesOf(details: Record<string, unknown>): FieldReference[] {
  const list = details.referencedBy;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (r): r is FieldReference =>
      !!r &&
      typeof r === 'object' &&
      typeof (r as FieldReference).objectApiName === 'string' &&
      typeof (r as FieldReference).fieldApiName === 'string',
  );
}

/** The object's Fields & Relationships tab. */
export function fieldsTabPath(objectApiName: string): string {
  return `${SETUP_OBJECTS_PATH}/${encodeURIComponent(objectApiName)}?tab=fields`;
}

/** A field's detail page, or a page under it (`/edit`). */
export function fieldPath(objectApiName: string, fieldApiName: string, suffix = ''): string {
  return `${SETUP_OBJECTS_PATH}/${encodeURIComponent(objectApiName)}/fields/${encodeURIComponent(fieldApiName)}${suffix}`;
}

/** The New Custom Field wizard of an object. */
export function newFieldPath(objectApiName: string): string {
  return `${SETUP_OBJECTS_PATH}/${encodeURIComponent(objectApiName)}/fields/new`;
}

/** Relationship levels the Insert Field picker can step into (FORMULA_MAX_RELATIONSHIP_DEPTH). */
export { FORMULA_MAX_RELATIONSHIP_DEPTH } from '@novacrm/shared';

/**
 * Whether a formula (even an unfinished one) reads fields of related records
 * (`Account__r.Name`): text in quotes is ignored.
 */
export function hasCrossObjectReference(formula: string): boolean {
  const code = formula.replace(/"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?/g, '""');
  return /(?:^|[^A-Za-z0-9_.])[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_]/.test(code);
}

/** The text the picker inserts: `Account__r.Owner__r.Name` (relationship names, then the field). */
export function formulaFieldPath(relationships: readonly string[], fieldApiName: string): string {
  return [...relationships, fieldApiName].join('.');
}
