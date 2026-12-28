import { z } from 'zod';
import {
  DEFAULT_TIME_ZONE,
  FIELD_LIMITS,
  type FieldTypeKey,
  type RollUpResultType,
} from './field-types';
import { FIELD_META_LIMITS } from './fields';
import type { EvaluateFormulaResult } from './formula/evaluator';
import { formulaDecimalPlaces, type FormulaReturnType, isNumericReturnType } from './formula/types';
import type { ObjectPermissionFlags } from './permissions';
import type { SystemColumn } from './system-fields';

/**
 * Record values (Milestone 4-B): validation and normalisation of one field
 * value by type, the display value shown next to it, encrypted text masks,
 * and the request / response shapes of the records API.
 * The API and the web forms use the same rules.
 *
 * Storage in records.data (jsonb), keyed by field api_name:
 * - number / currency / percent: canonical decimal **string** ("12000000",
 *   "-0.5"), so 18 digits never lose precision; SQL casts with ::numeric.
 * - date "YYYY-MM-DD" · datetime ISO UTC "…Z" · time "HH:mm:ss.SSS"
 * - checkbox boolean · geolocation { latitude, longitude }
 * - picklist api_name · multi-select picklist api_name[] (never labels)
 * - lookup / master-detail: related record id
 * - encrypted text: ciphertext (the API encrypts / decrypts)
 * A blank value is not stored (the key is absent).
 */

export type RecordLocale = 'ja' | 'en';

export interface RecordPicklistValue {
  apiName: string;
  labelJa: string;
  labelEn: string;
  isActive: boolean;
  isDefault: boolean;
}

/** What value validation and display need to know about a field. */
export interface RecordFieldMeta {
  apiName: string;
  type: FieldTypeKey;
  length: number | null;
  decimalPlaces: number | null;
  /** field_definitions.config (type-specific settings). */
  config: Record<string, unknown>;
  /** Picklist values in their defined order (picklist types only). */
  picklistValues: readonly RecordPicklistValue[];
  /**
   * Roll-up summary only: how the value is shown (rollUpResultType());
   * decimalPlaces are then the aggregated field's (0 for COUNT).
   */
  rollUpResultType?: RollUpResultType | null;
}

/** Error codes of a value (message keys of the API's catalog, ja + en). */
export type RecordValueIssueCode =
  | 'FIELD_INVALID'
  | 'FIELD_INVALID_TYPE'
  | 'FIELD_TOO_LONG'
  | 'FIELD_INVALID_NUMBER'
  | 'FIELD_TOO_MANY_DIGITS'
  | 'FIELD_TOO_MANY_DECIMALS'
  | 'FIELD_INVALID_EMAIL'
  | 'FIELD_INVALID_URL'
  | 'FIELD_INVALID_DATE'
  | 'FIELD_INVALID_DATETIME'
  | 'FIELD_INVALID_TIME'
  | 'FIELD_INVALID_GEOLOCATION'
  | 'FIELD_INVALID_PICKLIST'
  | 'FIELD_INACTIVE_PICKLIST'
  | 'FIELD_INVALID_REFERENCE'
  | 'FIELD_READ_ONLY'
  | 'FIELD_MASKED_VALUE';

export interface RecordValueIssue {
  code: RecordValueIssueCode;
  params?: Record<string, string | number>;
}

/** `value` null means blank. */
export type RecordValueResult =
  { ok: true; value: unknown } | { ok: false; issue: RecordValueIssue };

export const RECORD_VALUE_LIMITS = {
  emailMaxLength: 80,
  urlMaxLength: 255,
  phoneMaxLength: FIELD_META_LIMITS.phoneMaxLength,
  /** Unrestricted picklist value typed by the user. */
  picklistValueMaxLength: FIELD_LIMITS.picklistValueMaxLength,
  multiPicklistMaxValues: 100,
} as const;

// --- decimals --------------------------------------------------------------------------

const DECIMAL = /^([+-])?(\d+)(?:\.(\d+))?$/;

/**
 * The canonical decimal string of a number: no leading zeros, no trailing
 * fractional zeros, no "-0" ("0012.50" → "12.5"). Accepts a string (exact)
 * or a JS number that is still exact (a safe integer or a plain decimal).
 * Returns null when it is not a number.
 */
export function normalizeDecimal(input: unknown): string | null {
  let text: string;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    // Larger integers were already rounded by JSON.parse: send them as strings.
    if (Number.isInteger(input) && !Number.isSafeInteger(input)) return null;
    text = String(input);
    if (/e/i.test(text)) return null;
  } else if (typeof input === 'string') {
    text = input.trim();
  } else {
    return null;
  }
  const m = DECIMAL.exec(text);
  if (!m) return null;
  const int = (m[2] ?? '0').replace(/^0+(?=\d)/, '');
  const frac = (m[3] ?? '').replace(/0+$/, '');
  const negative = m[1] === '-' && !(int === '0' && frac === '');
  return `${negative ? '-' : ''}${int}${frac ? `.${frac}` : ''}`;
}

/** Digits before and after the decimal point of a canonical decimal string. */
export function decimalDigits(value: string): { integer: number; fraction: number } {
  const [int = '', frac = ''] = value.replace(/^-/, '').split('.');
  return { integer: int === '0' ? 0 : int.length, fraction: frac.length };
}

// --- dates and times ---------------------------------------------------------------------

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?$/;

function isValidDate(value: string): boolean {
  const m = DATE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().startsWith(value);
}

/** "YYYY-MM-DD" (a real calendar date) or null. */
export function normalizeDate(input: unknown): string | null {
  return typeof input === 'string' && isValidDate(input.trim()) ? input.trim() : null;
}

/** ISO 8601 with an offset ("…Z" or "+09:00") → ISO UTC "…Z", or null. */
export function normalizeDateTime(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!DATETIME.test(text) || !isValidDate(text.slice(0, 10))) return null;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** "HH:mm", "HH:mm:ss" or "HH:mm:ss.SSS" → "HH:mm:ss.SSS", or null. No time zone. */
export function normalizeTime(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const m = TIME.exec(input.trim());
  if (!m) return null;
  return `${m[1]}:${m[2]}:${m[3] ?? '00'}.${(m[4] ?? '').padEnd(3, '0')}`;
}

// --- encrypted text masks ----------------------------------------------------------------

export interface EncryptedMaskConfig {
  mask_type?: unknown;
  mask_char?: unknown;
}

function maskChar(config: EncryptedMaskConfig): string {
  return config.mask_char === 'X' ? 'X' : '*';
}

/**
 * The masked form of an encrypted text value (Salesforce mask types):
 * all → "*******", last_four → "****5678", credit_card → "****-****-****-5678".
 * Values of 4 characters or fewer are masked completely.
 */
export function maskEncryptedValue(plain: string, config: EncryptedMaskConfig): string {
  const c = maskChar(config);
  const chars = [...plain];
  const lastFour = chars.length > 4 ? chars.slice(-4).join('') : c.repeat(chars.length);
  switch (config.mask_type) {
    case 'last_four':
      return chars.length > 4 ? c.repeat(chars.length - 4) + lastFour : c.repeat(chars.length);
    case 'credit_card':
      return `${c.repeat(4)}-${c.repeat(4)}-${c.repeat(4)}-${lastFour}`;
    default:
      return c.repeat(chars.length);
  }
}

/**
 * True when a value sent for an encrypted field is (or looks like) a masked
 * value the API returned, so it must not overwrite the stored secret:
 * it equals the mask of the current value, or it has the shape of the
 * field's mask (only mask characters, then at most the last four).
 */
export function looksMaskedValue(
  value: string,
  config: EncryptedMaskConfig,
  currentPlain?: string | null,
): boolean {
  if (currentPlain != null && value === maskEncryptedValue(currentPlain, config)) return true;
  const c = maskChar(config) === 'X' ? 'X' : '\\*';
  const shapes = [new RegExp(`^${c}+$`)];
  if (config.mask_type === 'last_four') shapes.push(new RegExp(`^${c}+.{1,4}$`, 'su'));
  if (config.mask_type === 'credit_card') {
    shapes.push(new RegExp(`^${c}{4}-${c}{4}-${c}{4}-.{1,4}$`, 'su'));
  }
  return shapes.some((re) => re.test(value));
}

// --- validation ------------------------------------------------------------------------

const ok = (value: unknown): RecordValueResult => ({ ok: true, value });
const fail = (
  code: RecordValueIssueCode,
  params?: RecordValueIssue['params'],
): RecordValueResult =>
  params ? { ok: false, issue: { code, params } } : { ok: false, issue: { code } };

const URL_PATTERN = /^https?:\/\/[^\s/?#]+[^\s]*$/i;
const emailSchema = z.email();
const uuidSchema = z.uuid();

export interface ValidateValueOptions {
  /**
   * The value stored now (an update), for the rules that compare with it:
   * an inactive picklist value may be kept, and a masked encrypted value is
   * recognised. For encrypted text: the decrypted current value.
   */
  existing?: unknown;
}

function text(input: unknown, max: number, trim: boolean): RecordValueResult {
  if (typeof input !== 'string') return fail('FIELD_INVALID_TYPE');
  const value = trim ? input.trim() : input;
  if (value === '' || (!trim && value.trim() === '')) return ok(null);
  if ([...value].length > max) return fail('FIELD_TOO_LONG', { max });
  return ok(value);
}

function picklistValue(
  field: RecordFieldMeta,
  input: unknown,
  keep: (apiName: string) => boolean,
): RecordValueResult {
  if (typeof input !== 'string') return fail('FIELD_INVALID_TYPE');
  const wanted = input.trim();
  if (wanted === '') return ok(null);
  const found = field.picklistValues.find((v) => v.apiName.toLowerCase() === wanted.toLowerCase());
  if (found) {
    if (!found.isActive && !keep(found.apiName)) return fail('FIELD_INACTIVE_PICKLIST');
    return ok(found.apiName);
  }
  if (field.config.restricted !== false) return fail('FIELD_INVALID_PICKLIST');
  if (wanted.length > RECORD_VALUE_LIMITS.picklistValueMaxLength) {
    return fail('FIELD_TOO_LONG', { max: RECORD_VALUE_LIMITS.picklistValueMaxLength });
  }
  return ok(wanted);
}

function numberValue(field: RecordFieldMeta, input: unknown): RecordValueResult {
  if (typeof input === 'string' && input.trim() === '') return ok(null);
  const value = normalizeDecimal(input);
  if (value === null) return fail('FIELD_INVALID_NUMBER');
  const digits = decimalDigits(value);
  const maxInteger = field.length ?? FIELD_LIMITS.numberMaxDigits;
  const maxFraction = field.decimalPlaces ?? 0;
  if (digits.integer > maxInteger) return fail('FIELD_TOO_MANY_DIGITS', { max: maxInteger });
  if (digits.fraction > maxFraction) return fail('FIELD_TOO_MANY_DECIMALS', { max: maxFraction });
  return ok(value);
}

/** Decimal places of a geolocation (the decimal_places column; 6 by default). */
function geolocationPlaces(field: RecordFieldMeta): number {
  if (field.decimalPlaces !== null) return field.decimalPlaces;
  return typeof field.config.decimal_places === 'number' ? field.config.decimal_places : 6;
}

function geolocationValue(field: RecordFieldMeta, input: unknown): RecordValueResult {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('FIELD_INVALID_GEOLOCATION');
  }
  const { latitude, longitude, ...rest } = input as Record<string, unknown>;
  if (latitude == null && longitude == null && Object.keys(rest).length === 0) return ok(null);
  if (
    Object.keys(rest).length > 0 ||
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return fail('FIELD_INVALID_GEOLOCATION');
  }
  const places = geolocationPlaces(field);
  const round = (n: number) => Number(n.toFixed(places));
  return ok({ latitude: round(latitude), longitude: round(longitude) });
}

/**
 * Validates one value sent for a field and returns what is stored
 * (normalised; null = blank). Does not check `required` (the caller knows
 * whether the record is new) nor whether a referenced record exists.
 * Rich text must be sanitised before (the length counts the sanitised HTML).
 */
export function validateFieldValue(
  field: RecordFieldMeta,
  input: unknown,
  options: ValidateValueOptions = {},
): RecordValueResult {
  if (input === undefined || input === null) {
    return ok(field.type === 'checkbox' ? false : null);
  }
  switch (field.type) {
    case 'auto_number':
    case 'formula':
    case 'roll_up_summary':
    case 'external_lookup':
      return fail('FIELD_READ_ONLY');
    case 'text':
      return text(input, field.length ?? FIELD_LIMITS.textMaxLength, true);
    case 'text_area':
      return text(input, FIELD_LIMITS.textAreaMaxLength, false);
    case 'long_text_area':
    case 'rich_text_area':
      return text(input, field.length ?? FIELD_LIMITS.longTextMaxLength, false);
    case 'phone':
      return text(input, RECORD_VALUE_LIMITS.phoneMaxLength, true);
    case 'encrypted_text': {
      const result = text(input, field.length ?? FIELD_LIMITS.encryptedMaxLength, true);
      if (!result.ok || result.value === null) return result;
      const current = typeof options.existing === 'string' ? options.existing : null;
      if (looksMaskedValue(result.value as string, field.config, current)) {
        return fail('FIELD_MASKED_VALUE');
      }
      return result;
    }
    case 'email': {
      const result = text(input, RECORD_VALUE_LIMITS.emailMaxLength, true);
      if (!result.ok || result.value === null) return result;
      return emailSchema.safeParse(result.value).success ? result : fail('FIELD_INVALID_EMAIL');
    }
    case 'url': {
      const result = text(input, RECORD_VALUE_LIMITS.urlMaxLength, true);
      if (!result.ok || result.value === null) return result;
      return URL_PATTERN.test(result.value as string) ? result : fail('FIELD_INVALID_URL');
    }
    case 'checkbox':
      return typeof input === 'boolean' ? ok(input) : fail('FIELD_INVALID_TYPE');
    case 'number':
    case 'currency':
    case 'percent':
      return numberValue(field, input);
    case 'date': {
      if (input === '') return ok(null);
      const value = normalizeDate(input);
      return value === null ? fail('FIELD_INVALID_DATE') : ok(value);
    }
    case 'datetime': {
      if (input === '') return ok(null);
      const value = normalizeDateTime(input);
      return value === null ? fail('FIELD_INVALID_DATETIME') : ok(value);
    }
    case 'time': {
      if (input === '') return ok(null);
      const value = normalizeTime(input);
      return value === null ? fail('FIELD_INVALID_TIME') : ok(value);
    }
    case 'geolocation':
      return geolocationValue(field, input);
    case 'picklist':
      return picklistValue(field, input, (v) => options.existing === v);
    case 'multi_picklist': {
      if (!Array.isArray(input)) return fail('FIELD_INVALID_TYPE');
      if (input.length > RECORD_VALUE_LIMITS.multiPicklistMaxValues) return fail('FIELD_INVALID');
      const existing = Array.isArray(options.existing) ? options.existing : [];
      const chosen: string[] = [];
      for (const item of input) {
        const result = picklistValue(field, item, (v) => existing.includes(v));
        if (!result.ok) return result;
        if (result.value !== null && !chosen.includes(result.value as string)) {
          chosen.push(result.value as string);
        }
      }
      if (chosen.length === 0) return ok(null);
      // Defined order; values outside the list (unrestricted) keep theirs, at the end.
      const order = (v: string) => {
        const i = field.picklistValues.findIndex((p) => p.apiName === v);
        return i === -1 ? Number.MAX_SAFE_INTEGER : i;
      };
      return ok(
        chosen
          .map((v, i) => ({ v, i }))
          .sort((a, b) => order(a.v) - order(b.v) || a.i - b.i)
          .map((x) => x.v),
      );
    }
    case 'lookup':
    case 'master_detail': {
      if (input === '') return ok(null);
      if (typeof input !== 'string' || !uuidSchema.safeParse(input).success) {
        return fail('FIELD_INVALID_REFERENCE');
      }
      return ok(input.toLowerCase());
    }
  }
}

/**
 * The value a new record gets for a field the request did not send:
 * checkbox → its default (checked / unchecked); picklist → the default
 * value(s); other types → the field's default value; otherwise null.
 */
export function defaultFieldValue(field: RecordFieldMeta, defaultValue: string | null): unknown {
  switch (field.type) {
    case 'checkbox':
      return field.config.default_checked === true;
    case 'picklist':
      return field.picklistValues.find((v) => v.isDefault && v.isActive)?.apiName ?? null;
    case 'multi_picklist': {
      const values = field.picklistValues.filter((v) => v.isDefault && v.isActive);
      return values.length > 0 ? values.map((v) => v.apiName) : null;
    }
    default: {
      if (defaultValue === null) return null;
      const result = validateFieldValue(field, defaultValue);
      return result.ok ? result.value : null;
    }
  }
}

// --- display -----------------------------------------------------------------------------

export interface DisplayOptions {
  locale: RecordLocale;
  /** Time zone of Date/Time values (only those; dates and times have none). */
  timeZone?: string;
}

function formatDecimal(value: string, places: number, currency?: string) {
  // String input keeps all 18 digits exact (Intl.NumberFormat v3). Grouping
  // is the same in ja and en; en-US also gives the half-width "¥" (ja-JP: "￥").
  return new Intl.NumberFormat('en-US', {
    ...(currency ? { style: 'currency', currency, currencyDisplay: 'narrowSymbol' } : {}),
    minimumFractionDigits: places,
    maximumFractionDigits: places,
    roundingMode: 'halfExpand',
  }).format(value as Intl.StringNumericLiteral);
}

function toDms(value: number, positive: string, negative: string): string {
  const abs = Math.abs(value);
  const degrees = Math.floor(abs);
  const minutesFull = (abs - degrees) * 60;
  const minutes = Math.floor(minutesFull);
  const seconds = (minutesFull - minutes) * 60;
  return `${degrees}°${minutes}'${seconds.toFixed(2)}"${value < 0 ? negative : positive}`;
}

/**
 * The display value shown next to a stored value: "¥12,000,000", "10%",
 * a picklist label in the locale, dates as "2027/03/31" (ja) or
 * "03/31/2027" (en), Date/Time values in the time zone (default Asia/Tokyo).
 * Dates and times are shown as stored (no time zone).
 * Formula values are shown like a field of their return type (decimal
 * places: the field's, else 0 for currency and 2 for number / percent).
 * Lookups (record name) and encrypted text (mask) are filled in by the API.
 */
export function formatFieldValue(
  field: RecordFieldMeta,
  value: unknown,
  options: DisplayOptions,
): string | null {
  if (value === null || value === undefined) return null;
  const { locale } = options;
  switch (field.type) {
    case 'roll_up_summary': {
      const type = field.rollUpResultType;
      if (!type) return null;
      return formatFieldValue({ ...field, type, rollUpResultType: undefined }, value, options);
    }
    case 'formula': {
      const returnType = field.config.return_type as FormulaReturnType | undefined;
      if (!returnType) return null;
      const decimalPlaces = isNumericReturnType(returnType)
        ? formulaDecimalPlaces(returnType, field.decimalPlaces)
        : field.decimalPlaces;
      return formatFieldValue({ ...field, type: returnType, decimalPlaces }, value, options);
    }
    case 'lookup':
    case 'master_detail':
      return null;
    case 'checkbox':
      if (locale === 'ja') return value === true ? 'はい' : 'いいえ';
      return value === true ? 'Yes' : 'No';
    case 'number':
    case 'currency':
    case 'percent': {
      const decimal = normalizeDecimal(value);
      if (decimal === null) return String(value);
      const places = field.decimalPlaces ?? 0;
      if (field.type === 'currency') return formatDecimal(decimal, places, 'JPY');
      const text = formatDecimal(decimal, places);
      return field.type === 'percent' ? `${text}%` : text;
    }
    case 'date': {
      if (typeof value !== 'string' || !isValidDate(value)) return String(value);
      const [y, m, d] = value.split('-');
      return locale === 'ja' ? `${y}/${m}/${d}` : `${m}/${d}/${y}`;
    }
    case 'datetime': {
      const ms = typeof value === 'string' ? Date.parse(value) : NaN;
      if (Number.isNaN(ms)) return String(value);
      return new Intl.DateTimeFormat(locale === 'ja' ? 'ja-JP' : 'en-US', {
        timeZone: options.timeZone ?? DEFAULT_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: locale === 'en',
      }).format(new Date(ms));
    }
    case 'time': {
      const m = typeof value === 'string' ? TIME.exec(value) : null;
      if (!m) return String(value);
      const hours = Number(m[1]);
      if (locale === 'ja') return `${m[1]}:${m[2]}`;
      return `${hours % 12 === 0 ? 12 : hours % 12}:${m[2]} ${hours < 12 ? 'AM' : 'PM'}`;
    }
    case 'geolocation': {
      const { latitude, longitude } = value as { latitude?: unknown; longitude?: unknown };
      if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
      if (field.config.notation === 'dms') {
        return `${toDms(latitude, 'N', 'S')} ${toDms(longitude, 'E', 'W')}`;
      }
      const places = geolocationPlaces(field);
      return `${latitude.toFixed(places)}, ${longitude.toFixed(places)}`;
    }
    case 'picklist':
      return picklistLabel(field, String(value), locale);
    case 'multi_picklist':
      return Array.isArray(value)
        ? value.map((v) => picklistLabel(field, String(v), locale)).join('; ')
        : null;
    default:
      return typeof value === 'string' ? value : String(value);
  }
}

function picklistLabel(field: RecordFieldMeta, apiName: string, locale: RecordLocale): string {
  const v = field.picklistValues.find((p) => p.apiName === apiName);
  if (!v) return apiName;
  return locale === 'ja' ? v.labelJa : v.labelEn;
}

/** A user's name in the locale: last name first in ja ("山田 太郎"), first name first in en ("Taro Yamada"). */
export function formatUserName(
  user: { lastName: string; firstName: string | null },
  locale: RecordLocale,
): string {
  if (!user.firstName) return user.lastName;
  return locale === 'ja'
    ? `${user.lastName} ${user.firstName}`
    : `${user.firstName} ${user.lastName}`;
}

/** Shown after the name of a deactivated user. */
const INACTIVE_USER_MARK = { ja: '(無効)', en: '(Inactive)' } as const;

/** A user reference as people see it: 「山田 太郎 (無効)」 when the user was deactivated. */
export function userRefDisplay(ref: RecordUserRef, locale: string): string {
  if (ref.isActive) return ref.name;
  return `${ref.name} ${INACTIVE_USER_MARK[locale === 'en' ? 'en' : 'ja']}`;
}

// --- list: sort and filter ------------------------------------------------------------------

/** Field types a list can be sorted by. */
export const SORTABLE_FIELD_TYPES: readonly FieldTypeKey[] = [
  'auto_number',
  'text',
  'text_area',
  'phone',
  'email',
  'url',
  'picklist',
  'number',
  'currency',
  'percent',
  'roll_up_summary',
  'date',
  'datetime',
  'time',
  'checkbox',
  'lookup',
  'master_detail',
];

export const RECORD_FILTER_OPERATORS = ['eq', 'contains', 'gte', 'lte'] as const;
export type RecordFilterOperator = (typeof RECORD_FILTER_OPERATORS)[number];

const TEXT_FILTER_TYPES: readonly FieldTypeKey[] = [
  'auto_number',
  'text',
  'text_area',
  'long_text_area',
  'phone',
  'email',
  'url',
];
const RANGE_FILTER_TYPES: readonly FieldTypeKey[] = [
  'number',
  'currency',
  'percent',
  'roll_up_summary',
  'date',
  'datetime',
  'time',
];

/** Whether `field op value` is a filter the list accepts. */
export function isFilterSupported(type: FieldTypeKey, op: RecordFilterOperator): boolean {
  switch (op) {
    case 'contains':
      return TEXT_FILTER_TYPES.includes(type);
    case 'gte':
    case 'lte':
      return RANGE_FILTER_TYPES.includes(type);
    case 'eq':
      return (
        TEXT_FILTER_TYPES.includes(type) ||
        RANGE_FILTER_TYPES.includes(type) ||
        ['checkbox', 'picklist', 'multi_picklist', 'lookup', 'master_detail'].includes(type)
      );
  }
}

/** Searched by `q`: the record name and these text types. */
export const SEARCHABLE_FIELD_TYPES: readonly FieldTypeKey[] = [
  'auto_number',
  'text',
  'text_area',
  'phone',
  'email',
  'url',
];

/** System columns a list can be sorted by (besides fields). */
export const RECORD_SYSTEM_SORT_KEYS = ['createdAt', 'updatedAt'] as const;

export const RECORD_LIST_LIMITS = {
  defaultLimit: 50,
  maxLimit: 200,
  searchMaxLength: 100,
  filterValueMaxLength: 255,
} as const;

// --- API shapes ---------------------------------------------------------------------------

/** Body of POST /records/:object and PATCH /records/:object/:id. */
export const recordWriteSchema = z.strictObject({
  /** Field values keyed by field api_name (the record name is `Name`). Null clears a value. */
  data: z.record(z.string(), z.unknown()).default({}),
  /**
   * Owner (an active user of the tenant); the caller by default. Same as
   * `data.OwnerId`. Refused (409) on detail records: they have their master's owner.
   */
  ownerId: z.uuid().optional(),
});
export type RecordWriteInput = z.output<typeof recordWriteSchema>;

export interface RecordFieldValue {
  /**
   * The stored value (encrypted text: masked unless the profile may view it).
   * Formula fields: the computed value, stored-like (numbers as decimal strings).
   */
  value: unknown;
  /** Formatted for people in the request's locale; null when blank. "#Error!" for a formula error. */
  display: string | null;
  /** Formula fields only: why the value could not be computed (display is "#Error!"). */
  error?: { code: string; message: { ja: string; en: string } };
}

/** What a formula field shows when its value cannot be computed (Salesforce). */
export const FORMULA_ERROR_DISPLAY = '#Error!';

/** A number as a plain decimal string ("1234.5", never "1e+21"). */
function plainDecimal(value: number): string {
  const text = String(value);
  if (!/e/i.test(text)) return text;
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
}

/**
 * The API value of a formula field from its evaluation: numbers become
 * decimal strings like number fields, errors show "#Error!" (that field only).
 */
export function formulaResultValue(
  field: RecordFieldMeta,
  result: EvaluateFormulaResult,
  options: DisplayOptions,
): RecordFieldValue {
  if (!result.ok) {
    return {
      value: null,
      display: FORMULA_ERROR_DISPLAY,
      error: { code: result.error.code, message: result.error.message },
    };
  }
  const value = typeof result.value === 'number' ? plainDecimal(result.value) : result.value;
  return { value, display: formatFieldValue(field, value, options) };
}

export interface RecordUserRef {
  id: string;
  name: string;
  /** false when the user was deactivated (shown with userRefDisplay()). */
  isActive: boolean;
}

export interface RecordDetail {
  id: string;
  objectApiName: string;
  name: string;
  /** The system fields; null when field-level security hides the field (OwnerId, CreatedById, …). */
  owner: RecordUserRef | null;
  createdBy: RecordUserRef | null;
  createdAt: string | null;
  updatedBy: RecordUserRef | null;
  updatedAt: string | null;
  /** Every field the caller's profile may see, keyed by api_name. */
  fields: Record<string, RecordFieldValue>;
}

export interface RecordListResponse {
  records: RecordDetail[];
  /** Pass as `cursor` for the next page; null on the last page. */
  nextCursor: string | null;
  /** Records matching the search and filters (all pages). */
  totalCount: number;
}

// --- describe and navigation (Milestone 4-C) ---------------------------------------------

/** The object a lookup / master-detail field points at, as the caller sees it. */
export interface RecordRelatedObject {
  apiName: string;
  labelJa: string;
  labelEn: string;
  /** Whether the caller may open its records (read permission and deployment status). */
  readable: boolean;
}

/**
 * A field of GET /records/:object/describe: everything the list, form
 * (M4-D) and detail page (M4-E) need. Only fields the caller can see.
 */
export interface RecordDescribeField extends RecordFieldMeta {
  labelJa: string;
  labelEn: string;
  helpText: string | null;
  /** The form must ask for a value (required, master-detail, record name typed by people). */
  required: boolean;
  /** The caller cannot change it (FLS read-only, computed type, auto-numbered record name). */
  readOnly: boolean;
  isNameField: boolean;
  /** A custom field (field_definitions.is_custom). */
  isCustom: boolean;
  /** Stored default (see defaultFieldValue()). */
  defaultValue: string | null;
  visibleLines: number | null;
  /** Position on the default page layout (0-based); null when not on it. */
  layoutOrder: number | null;
  /** Whether `?sort=<apiName>` is accepted. */
  sortable: boolean;
  /** Null for the user lookups of system fields too (users have no record page). */
  relatedObject: RecordRelatedObject | null;
  /** System fields only (OwnerId, CreatedById, …). */
  systemColumn?: SystemColumn;
}

/** Response of GET /records/:object/describe. */
export interface RecordObjectDescribe {
  apiName: string;
  labelJa: string;
  labelEn: string;
  pluralJa: string;
  pluralEn: string;
  isCustom: boolean;
  color: string | null;
  deploymentStatus: 'in_development' | 'deployed';
  recordNameType: 'text' | 'auto_number';
  /** Track Field History: GET …/history is available. */
  trackFieldHistory: boolean;
  /** Notes & Attachments: GET …/notes and …/attachments are available. */
  notesAndAttachments: boolean;
  /** ToDos and events (the object's "Allow Activities" option). */
  allowActivities: boolean;
  /**
   * Detail object of a master-detail relationship: the owner is always the
   * (first) master's owner and cannot be changed on the record.
   */
  ownerFollowsMaster: boolean;
  /** The caller's object permissions. */
  permissions: ObjectPermissionFlags;
  /** Visible fields: those on the page layout in layout order, then the others in field order. */
  fields: RecordDescribeField[];
  /** api_names of the list view columns (see pickListColumns()). */
  listColumns: string[];
}

/** Number of list view columns. */
export const LIST_VIEW_MAX_COLUMNS = 6;

/** Types never shown as list columns (multi-line text, like the prototype). */
const NON_LIST_COLUMN_TYPES: readonly FieldTypeKey[] = [
  'text_area',
  'long_text_area',
  'rich_text_area',
];

/**
 * List view columns: the record name first, then the next visible fields on
 * the page layout in layout order (no multi-line text), LIST_VIEW_MAX_COLUMNS
 * in all. `fields` must hold visible fields only.
 */
export function pickListColumns(
  fields: readonly Pick<RecordDescribeField, 'apiName' | 'type' | 'isNameField' | 'layoutOrder'>[],
): string[] {
  const name = fields.find((f) => f.isNameField);
  const others = fields
    .filter((f) => !f.isNameField && f.layoutOrder !== null)
    .filter((f) => !NON_LIST_COLUMN_TYPES.includes(f.type))
    .sort((a, b) => a.layoutOrder! - b.layoutOrder!);
  return [...(name ? [name] : []), ...others].slice(0, LIST_VIEW_MAX_COLUMNS).map((f) => f.apiName);
}
