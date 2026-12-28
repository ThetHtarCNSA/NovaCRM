import {
  type FieldTypeKey,
  type RecordDescribeField,
  type RecordDetail,
  type RecordObjectDescribe,
  type RecordValueIssue,
  validateFieldValue,
  defaultFieldValue,
  isAuditColumn,
} from '@novacrm/shared';

/*
 * Record create / edit form (Milestone 4-D): which fields the form shows,
 * the values it starts with, the API body it sends and the checks it runs
 * before sending. Kept free of React for unit tests; the inputs are in
 * components/records/form/.
 *
 * Form values are what the inputs hold (mostly text); `toApiValue()` turns
 * them into the values of POST / PATCH /records/:object, which the shared
 * `validateFieldValue()` checks exactly as the API does.
 */

/** A record picked in a lookup / master-detail input. */
export interface LookupFormValue {
  id: string;
  name: string;
}

/** Latitude and longitude as typed. */
export interface GeoFormValue {
  latitude: string;
  longitude: string;
}

/**
 * What an input holds, by field type:
 * text types, numbers, date ("YYYY-MM-DD"), datetime ("YYYY-MM-DDTHH:mm" in
 * Asia/Tokyo), time ("HH:mm[:ss]"), picklist → string ('' = blank);
 * checkbox → boolean; multi-select → string[]; lookup → LookupFormValue | null;
 * geolocation → GeoFormValue.
 */
export type FormValue = string | boolean | string[] | LookupFormValue | GeoFormValue | null;
export type FormValues = Record<string, FormValue>;

/** Types the form never shows: computed values and external lookups. */
const HIDDEN_TYPES: readonly FieldTypeKey[] = ['formula', 'roll_up_summary', 'external_lookup'];

/** Types that take the whole width of the two-column form. */
const WIDE_TYPES: readonly FieldTypeKey[] = [
  'text_area',
  'long_text_area',
  'rich_text_area',
  'multi_picklist',
];

export const isWideField = (field: Pick<RecordDescribeField, 'type'>) =>
  WIDE_TYPES.includes(field.type);

/** Fields of the form: those on the page layout, in layout order, without computed types and audit fields. */
export function formFields(describe: Pick<RecordObjectDescribe, 'fields'>): RecordDescribeField[] {
  return describe.fields
    .filter(
      (f) =>
        f.layoutOrder !== null && !HIDDEN_TYPES.includes(f.type) && !isAuditColumn(f.systemColumn),
    )
    .sort((a, b) => a.layoutOrder! - b.layoutOrder!);
}

/** The value comes from an auto number (custom auto_number field or auto-numbered record name). */
export function isAutoNumbered(
  field: Pick<RecordDescribeField, 'type' | 'isNameField'>,
  describe: Pick<RecordObjectDescribe, 'recordNameType'>,
): boolean {
  return (
    field.type === 'auto_number' || (field.isNameField && describe.recordNameType === 'auto_number')
  );
}

/** Whether the user can type in the field (FLS, computed types, auto numbers). */
export function isEditable(
  field: Pick<RecordDescribeField, 'type' | 'isNameField' | 'readOnly' | 'config' | 'systemColumn'>,
  describe: Pick<RecordObjectDescribe, 'recordNameType'>,
  initialStored?: unknown,
): boolean {
  if (field.readOnly || isAutoNumbered(field, describe)) return false;
  // The owner is shown only: 「所有者の変更」 on the record page changes it.
  if (field.systemColumn) return false;
  // A detail record keeps its master unless reparenting is allowed (the API refuses it too).
  return !isMasterLocked(field, initialStored);
}

/** Too large for a cell, or masked: edited in the form only. */
const FORM_ONLY_TYPES: readonly FieldTypeKey[] = [
  'long_text_area',
  'rich_text_area',
  'encrypted_text',
];

/** Whether the field of this record can be edited in the list (the same rules as in the form). */
export function isInlineEditable(
  field: RecordDescribeField,
  describe: Pick<RecordObjectDescribe, 'recordNameType' | 'permissions'>,
  record: Pick<RecordDetail, 'fields'>,
): boolean {
  if (!describe.permissions.edit) return false;
  if (HIDDEN_TYPES.includes(field.type) || FORM_ONLY_TYPES.includes(field.type)) return false;
  return isEditable(field, describe, record.fields[field.apiName]?.value);
}

// --- numbers ------------------------------------------------------------------------------

/**
 * Number input as typed → plain ASCII decimal text: full-width digits and
 * signs become half-width, digit-group commas and spaces are removed
 * ("１２，０００" → "12000", "－３．５" → "-3.5"). Anything else is kept, so
 * the validator can say it is not a number.
 */
export function normalizeNumberInput(text: string): string {
  return text
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.')
    .replace(/[－−‐]/g, '-')
    .replace(/＋/g, '+')
    .replace(/[,，\s\u3000]/g, '');
}

// --- dates and times (Asia/Tokyo) ---------------------------------------------------------

/** Japan has no daylight saving time: Asia/Tokyo is always UTC+09:00. */
const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1000;
const LOCAL_DATETIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/;

/** Stored UTC datetime ("…Z") → datetime-local input value in Asia/Tokyo ("YYYY-MM-DDTHH:mm"). */
export function utcToTokyoInput(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms + TOKYO_OFFSET_MS).toISOString().slice(0, 16);
}

/**
 * datetime-local input value (Asia/Tokyo) → ISO 8601 with the +09:00 offset,
 * which the API stores in UTC. Returns the text unchanged when it is not a
 * local datetime (the validator then reports it).
 */
export function tokyoInputToIso(local: string): string {
  const m = LOCAL_DATETIME.exec(local.trim());
  return m ? `${m[1]}T${m[2]}:00+09:00` : local;
}

/** Stored time ("HH:mm:ss.SSS") → time input value ("HH:mm", or with seconds when set). */
function timeToInput(value: string): string {
  const [hm = '', sec = '00'] = [value.slice(0, 5), value.slice(6, 8)];
  return sec && sec !== '00' ? `${hm}:${sec}` : hm;
}

// --- form values --------------------------------------------------------------------------

/** Empty value of an input. */
export function blankFormValue(type: FieldTypeKey): FormValue {
  switch (type) {
    case 'checkbox':
      return false;
    case 'multi_picklist':
      return [];
    case 'lookup':
    case 'master_detail':
      return null;
    case 'geolocation':
      return { latitude: '', longitude: '' };
    default:
      return '';
  }
}

/**
 * A stored value (API `value`) → what the input shows. `display` is the
 * API's display text (the related record's name for lookups).
 */
export function toFormValue(
  field: Pick<RecordDescribeField, 'type'>,
  value: unknown,
  display: string | null = null,
): FormValue {
  if (value === null || value === undefined) return blankFormValue(field.type);
  switch (field.type) {
    case 'checkbox':
      return value === true;
    case 'multi_picklist':
      return Array.isArray(value) ? value.map(String) : [];
    case 'lookup':
    case 'master_detail':
      return typeof value === 'string' ? { id: value, name: display ?? value } : null;
    case 'geolocation': {
      const geo = value as { latitude?: unknown; longitude?: unknown };
      return {
        latitude: geo.latitude == null ? '' : String(geo.latitude),
        longitude: geo.longitude == null ? '' : String(geo.longitude),
      };
    }
    case 'datetime':
      return typeof value === 'string' ? utcToTokyoInput(value) : '';
    case 'time':
      return typeof value === 'string' ? timeToInput(value) : '';
    default:
      return typeof value === 'string' ? value : String(value);
  }
}

/** Text of a rich text editor with nothing typed ("<p></p>"). */
function isEmptyHtml(html: string): boolean {
  return html.replace(/<(p|br)\s*\/?>|<\/p>/gi, '').trim() === '';
}

/**
 * Form value → value sent to the API (null = blank / clear the value).
 * Date and time are sent as typed (no time zone); only datetime is converted
 * (Asia/Tokyo → ISO with offset).
 */
export function toApiValue(field: Pick<RecordDescribeField, 'type'>, value: FormValue): unknown {
  switch (field.type) {
    case 'checkbox':
      return value === true;
    case 'multi_picklist':
      return Array.isArray(value) && value.length > 0 ? value : null;
    case 'lookup':
    case 'master_detail':
      return value && typeof value === 'object' && 'id' in value ? value.id : null;
    case 'geolocation': {
      const geo = (value ?? { latitude: '', longitude: '' }) as GeoFormValue;
      const lat = normalizeNumberInput(geo.latitude);
      const lng = normalizeNumberInput(geo.longitude);
      if (lat === '' && lng === '') return null;
      // Not numbers ("abc") stay as text so the validator refuses them.
      const num = (s: string) => (s !== '' && Number.isFinite(Number(s)) ? Number(s) : s);
      return { latitude: num(lat), longitude: num(lng) };
    }
    case 'number':
    case 'currency':
    case 'percent': {
      const text = normalizeNumberInput(typeof value === 'string' ? value : '');
      return text === '' ? null : text;
    }
    case 'datetime': {
      const text = typeof value === 'string' ? value.trim() : '';
      return text === '' ? null : tokyoInputToIso(text);
    }
    case 'rich_text_area': {
      const text = typeof value === 'string' ? value : '';
      return isEmptyHtml(text) ? null : text;
    }
    default: {
      const text = typeof value === 'string' ? value : '';
      return text.trim() === '' ? null : text;
    }
  }
}

/** Whether a form value counts as blank (for the required check). */
export function isBlankFormValue(field: Pick<RecordDescribeField, 'type'>, value: FormValue) {
  if (field.type === 'checkbox') return false;
  return toApiValue(field, value) === null;
}

/** The values a form starts with. */
export interface FormStart {
  values: FormValues;
  /** Stored values of the record being edited (empty for a new record), by api_name. */
  stored: Record<string, unknown>;
}

/**
 * Starting values of a new record: the field's default value, the checkbox
 * default and the picklist default ("first value as default"), as the API
 * would fill them (shared defaultFieldValue()). `owner` is only shown: the
 * API sets it (the current user, or the master's owner on a detail record).
 */
export function newRecordStart(
  fields: readonly RecordDescribeField[],
  parent: FormParent | null = null,
  owner: LookupFormValue | null = null,
): FormStart {
  const values: FormValues = {};
  for (const field of fields) {
    if (field.systemColumn === 'owner_id') {
      values[field.apiName] = owner;
      continue;
    }
    values[field.apiName] =
      field.type === 'auto_number'
        ? ''
        : toFormValue(field, defaultFieldValue(field, field.defaultValue));
  }
  if (parent && parent.fieldApiName in values) {
    values[parent.fieldApiName] = { id: parent.id, name: parent.name };
  }
  return { values, stored: {} };
}

/** The parent of a record created from a related list (「+ 新規」). */
export interface FormParent {
  /** The lookup / master-detail field of the new record that points at the parent. */
  fieldApiName: string;
  id: string;
  name: string;
}

/**
 * Adds the parent to the body when its field is not on the page layout: the
 * form cannot show it, but the new record must still belong to the parent.
 * When the form shows the field, what the user left in it counts.
 */
export function withParent(
  data: Record<string, unknown>,
  fields: readonly Pick<RecordDescribeField, 'apiName'>[],
  parent: FormParent | null,
): Record<string, unknown> {
  if (!parent || fields.some((f) => f.apiName === parent.fieldApiName)) return data;
  return { ...data, [parent.fieldApiName]: parent.id };
}

/** Whether an existing detail record's master is fixed (reparenting not allowed). */
export function isMasterLocked(
  field: Pick<RecordDescribeField, 'type' | 'readOnly' | 'config'>,
  stored: unknown,
): boolean {
  return (
    field.type === 'master_detail' &&
    !field.readOnly &&
    field.config.allow_reparenting !== true &&
    stored !== undefined &&
    stored !== null
  );
}

/** Starting values of an existing record: its current values. */
export function editRecordStart(
  fields: readonly RecordDescribeField[],
  record: Pick<RecordDetail, 'name' | 'fields'>,
): FormStart {
  const values: FormValues = {};
  const stored: Record<string, unknown> = {};
  for (const field of fields) {
    const cell = record.fields[field.apiName];
    const value = cell?.value ?? (field.isNameField ? record.name : null);
    stored[field.apiName] = value;
    values[field.apiName] = toFormValue(field, value, cell?.display ?? null);
  }
  return { values, stored };
}

/** Whether a form value differs from its starting value. */
export function formValueChanged(a: FormValue | undefined, b: FormValue | undefined): boolean {
  return JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
}

// --- picklists ----------------------------------------------------------------------------

export interface PicklistOption {
  apiName: string;
  label: string;
  /** An inactive value (or one outside the list) the record already has. */
  inactive: boolean;
}

/**
 * Options of a picklist / multi-select: the active values, plus, when
 * editing, the inactive values (and values outside the list) the record
 * already has, so they still show (they cannot be picked on new records).
 */
export function picklistOptions(
  field: Pick<RecordDescribeField, 'picklistValues'>,
  locale: string,
  stored: unknown,
): PicklistOption[] {
  const kept = new Set(
    (Array.isArray(stored) ? stored : typeof stored === 'string' ? [stored] : []).map(String),
  );
  const options: PicklistOption[] = field.picklistValues
    .filter((v) => v.isActive || kept.has(v.apiName))
    .map((v) => ({
      apiName: v.apiName,
      label: locale === 'en' ? v.labelEn : v.labelJa,
      inactive: !v.isActive,
    }));
  for (const value of kept) {
    if (!field.picklistValues.some((v) => v.apiName === value)) {
      options.push({ apiName: value, label: value, inactive: true });
    }
  }
  return options;
}

// --- validation and body ------------------------------------------------------------------

export type FormIssue = { code: 'FIELD_REQUIRED' } | RecordValueIssue;

export type FormMode = 'create' | 'edit';

interface FormInput {
  describe: Pick<RecordObjectDescribe, 'recordNameType'>;
  fields: readonly RecordDescribeField[];
  mode: FormMode;
  start: FormStart;
  values: FormValues;
}

/** Fields the form sends: editable ones; when editing, only those the user changed. */
function sentFields({ describe, fields, mode, start, values }: FormInput) {
  return fields.filter(
    (f) =>
      isEditable(f, describe, mode === 'edit' ? start.stored[f.apiName] : undefined) &&
      (mode === 'create' || formValueChanged(values[f.apiName], start.values[f.apiName])),
  );
}

/**
 * Client-side checks before sending (the API runs the same ones again):
 * required fields, then the shared value rules. Returns issues by api_name.
 */
export function validateForm(input: FormInput): Record<string, FormIssue> {
  const issues: Record<string, FormIssue> = {};
  for (const field of sentFields(input)) {
    const value = input.values[field.apiName] ?? blankFormValue(field.type);
    if (field.required && isBlankFormValue(field, value)) {
      issues[field.apiName] = { code: 'FIELD_REQUIRED' };
      continue;
    }
    const result = validateFieldValue(field, toApiValue(field, value), {
      existing: input.start.stored[field.apiName],
    });
    if (!result.ok) issues[field.apiName] = result.issue;
  }
  return issues;
}

/**
 * The `data` of POST / PATCH /records/:object. A new record sends every
 * editable field (null when blank, so a default the user removed stays
 * removed); an edit sends only the changed fields, null for a cleared value.
 */
export function buildRecordData(input: FormInput): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const field of sentFields(input)) {
    data[field.apiName] = toApiValue(
      field,
      input.values[field.apiName] ?? blankFormValue(field.type),
    );
  }
  return data;
}

/**
 * Server field errors (`data.<ApiName>`) → messages by api_name; the others
 * (e.g. ownerId) are returned apart, for the form-level message.
 */
export function splitServerErrors(fieldErrors: Record<string, string>): {
  byField: Record<string, string>;
  other: string[];
} {
  const byField: Record<string, string> = {};
  const other: string[] = [];
  for (const [path, message] of Object.entries(fieldErrors)) {
    if (path.startsWith('data.')) byField[path.slice(5)] = message;
    else other.push(message);
  }
  return { byField, other };
}
