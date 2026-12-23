import { z } from 'zod';

/**
 * Field type registry: all 24 field types (matching Salesforce, CLAUDE.md §6).
 *
 * Each type defines its labels, storage shape, the options the "New Custom
 * Field" wizard offers, and a zod `configSchema` that validates the
 * type-specific settings with their limits.
 *
 * Settings are written in snake_case. A few of them are real columns of
 * `field_definitions` (length, decimal_places, visible_lines, unique,
 * case_sensitive, external_id); the rest is stored in `field_definitions.config`
 * (jsonb). `splitFieldSettings()` separates the two.
 *
 * UI input components and display formatters are added with the dynamic UI
 * (Milestone 4); they belong to apps/web, not to this package.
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

// --- API names ---------------------------------------------------------------

/** Same rule as the database CHECK on object_definitions / field_definitions. */
export const API_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;

/**
 * Custom objects and fields end in `__c` (two underscores + c).
 * A plain suffix check, never SQL LIKE, where `_` is a wildcard
 * ("Description" is not custom).
 */
export function isCustomApiName(apiName: string): boolean {
  return apiName.endsWith('__c');
}

// --- Limits ------------------------------------------------------------------

export const FIELD_LIMITS = {
  /** Text: length 1–255. */
  textMaxLength: 255,
  /** Text Area: fixed at 255. */
  textAreaMaxLength: 255,
  /** Text (Encrypted): up to 175. */
  encryptedMaxLength: 175,
  /** Text Area (Long / Rich): up to 131,072. */
  longTextMaxLength: 131_072,
  /** Number / Currency / Percent: length + decimal places ≤ 18. */
  numberMaxDigits: 18,
  /** Visible lines of long/rich text areas and multi-select picklists. */
  visibleLinesMin: 1,
  visibleLinesMax: 50,
  /** Formula source text. */
  formulaMaxLength: 3_900,
  /** Auto number display format. */
  autoNumberFormatMaxLength: 80,
  /** Digits in the `{0…}` placeholder of an auto number format. */
  autoNumberMaxDigits: 10,
  /** Geolocation decimal places. */
  geolocationMaxDecimals: 15,
  /** Picklist: values per field and length of one value. */
  picklistMaxValues: 1_000,
  picklistValueMaxLength: 255,
} as const;

// --- Reusable schema parts -----------------------------------------------------

const flag = z.boolean().default(false);
const id = z.uuid();
const optionalLabel = z.string().trim().min(1).max(80).optional();

/** Number / Currency / Percent: total digits = length + decimal places ≤ 18. */
function numericSchema(defaults: { length: number; decimal_places: number }) {
  return {
    length: z.number().int().min(1).max(FIELD_LIMITS.numberMaxDigits).default(defaults.length),
    decimal_places: z
      .number()
      .int()
      .min(0)
      .max(FIELD_LIMITS.numberMaxDigits - 1)
      .default(defaults.decimal_places),
  };
}

function digitsWithinLimit(v: { length: number; decimal_places: number }): boolean {
  return v.length + v.decimal_places <= FIELD_LIMITS.numberMaxDigits;
}
const DIGITS_MESSAGE = `length + decimal_places must be ≤ ${FIELD_LIMITS.numberMaxDigits}`;

const visibleLines = (defaultLines: number) =>
  z
    .number()
    .int()
    .min(FIELD_LIMITS.visibleLinesMin)
    .max(FIELD_LIMITS.visibleLinesMax)
    .default(defaultLines);

/**
 * Auto number display format, e.g. `A-{0000}` or `{YYYY}{MM}{DD}-{000}`.
 * Exactly one `{0…}` placeholder (1–10 zeros); other tokens: YYYY, YY, MM, DD.
 */
const AUTO_NUMBER_TOKEN = /\{([^}]*)\}/g;
const DATE_TOKENS = new Set(['YYYY', 'YY', 'MM', 'DD']);

export function autoNumberFormatError(format: string): string | null {
  if (format.length === 0 || format.length > FIELD_LIMITS.autoNumberFormatMaxLength) {
    return `display format must be 1–${FIELD_LIMITS.autoNumberFormatMaxLength} characters`;
  }
  let numberTokens = 0;
  for (const match of format.matchAll(AUTO_NUMBER_TOKEN)) {
    const token = match[1] ?? '';
    if (/^0+$/.test(token)) {
      if (token.length > FIELD_LIMITS.autoNumberMaxDigits) {
        return `{0…} may have at most ${FIELD_LIMITS.autoNumberMaxDigits} digits`;
      }
      numberTokens += 1;
    } else if (!DATE_TOKENS.has(token)) {
      return `unknown token {${token}}`;
    }
  }
  // Braces left over after removing valid tokens are unbalanced.
  if (/[{}]/.test(format.replace(AUTO_NUMBER_TOKEN, ''))) return 'unbalanced braces';
  if (numberTokens !== 1) return 'display format must contain exactly one {0…} placeholder';
  return null;
}

/** Default time zone for auto number date tokens (CLAUDE.md §10). */
export const DEFAULT_TIME_ZONE = 'Asia/Tokyo';

/**
 * The display value of auto number `n` in `format` (Salesforce rules):
 * `{000}` is the number padded with zeros to at least that many digits
 * (longer numbers are shown in full), `{YYYY}` `{YY}` `{MM}` `{DD}` are the
 * date of `date` in `timeZone`. Returns null when the format is not valid or
 * `n` is not a whole number of 0 or more.
 *
 *   formatAutoNumber('INV-{0000}', 7)           -> "INV-0007"
 *   formatAutoNumber('{YYYY}{MM}-{00}', 123, d) -> "202612-123"
 */
export function formatAutoNumber(
  format: string,
  n: number,
  date: Date = new Date(),
  timeZone: string = DEFAULT_TIME_ZONE,
): string | null {
  if (autoNumberFormatError(format) !== null) return null;
  if (!Number.isSafeInteger(n) || n < 0) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: 'year' | 'month' | 'day') => parts.find((p) => p.type === type)?.value ?? '';
  const year = part('year').padStart(4, '0');
  const tokens: Record<string, string> = {
    YYYY: year,
    YY: year.slice(-2),
    MM: part('month'),
    DD: part('day'),
  };
  return format.replace(AUTO_NUMBER_TOKEN, (_match, token: string) =>
    /^0+$/.test(token) ? String(n).padStart(token.length, '0') : (tokens[token] ?? ''),
  );
}

export const autoNumberFormatSchema = z.string().superRefine((value, ctx) => {
  const error = autoNumberFormatError(value);
  if (error) {
    ctx.addIssue({
      code: 'custom',
      message: error,
      params: { code: 'FIELD_INVALID_AUTO_NUMBER_FORMAT' },
    });
  }
});

// --- Config schemas per type -----------------------------------------------------

export const FORMULA_RETURN_TYPES = [
  'checkbox',
  'currency',
  'date',
  'datetime',
  'number',
  'percent',
  'text',
  'time',
] as const;
const NUMERIC_RETURN_TYPES: readonly string[] = ['currency', 'number', 'percent'];

/**
 * Salesforce limits of master-detail relationships: at most 2 per (detail)
 * object, and at most 3 objects in one chain (master → detail → subdetail).
 * The field API enforces them; the records API relies on them for cascades.
 */
export const MASTER_DETAIL_LIMITS = { perObject: 2, levels: 3 } as const;

export const ROLL_UP_FUNCTIONS = ['COUNT', 'SUM', 'MIN', 'MAX'] as const;
export type RollUpFunction = (typeof ROLL_UP_FUNCTIONS)[number];

/**
 * State of a roll-up field's background recalculation (every master record):
 * pending (queued) → running → ready, or failed (see recalcError).
 */
export const ROLL_UP_RECALC_STATUSES = ['pending', 'running', 'ready', 'failed'] as const;
export type RollUpRecalcStatus = (typeof ROLL_UP_RECALC_STATUSES)[number];

const lookupBase = {
  related_object_id: id,
  related_list_label_ja: optionalLabel,
  related_list_label_en: optionalLabel,
};

const picklistBase = {
  /** Only values defined in picklist_values may be saved. */
  restricted: z.boolean().default(true),
  sort_alphabetically: flag,
  /** The first value is the default for new records. */
  first_value_default: flag,
};

const empty = z.strictObject({});

const configSchemas = {
  auto_number: z.strictObject({
    display_format: autoNumberFormatSchema,
    starting_number: z.number().int().min(0).max(999_999_999).default(1),
    generate_for_existing: flag,
    external_id: flag,
  }),
  formula: z
    .strictObject({
      return_type: z.enum(FORMULA_RETURN_TYPES),
      formula: z.string().trim().min(1).max(FIELD_LIMITS.formulaMaxLength),
      decimal_places: z.number().int().min(0).max(FIELD_LIMITS.numberMaxDigits).optional(),
      blank_handling: z.enum(['zero', 'blank']).default('zero'),
    })
    .refine((v) => v.decimal_places === undefined || NUMERIC_RETURN_TYPES.includes(v.return_type), {
      message: 'decimal_places is only allowed for currency, number and percent formulas',
      path: ['decimal_places'],
    }),
  roll_up_summary: z
    .strictObject({
      /** The detail object (its master-detail field points at this object). */
      summarized_object_id: id,
      /**
       * id of the master-detail field of the detail object that links it to
       * this object. Optional on input: the API picks it when the detail
       * object has only one master-detail field to this object (always stored).
       */
      relationship_field_id: id.optional(),
      function: z.enum(ROLL_UP_FUNCTIONS),
      /** api_name of a number, currency or percent field on the detail object; not used by COUNT. */
      field_to_aggregate: z.string().regex(API_NAME_PATTERN).optional(),
    })
    .refine((v) => (v.function === 'COUNT') === (v.field_to_aggregate === undefined), {
      message: 'field_to_aggregate is required for SUM/MIN/MAX and not allowed for COUNT',
      path: ['field_to_aggregate'],
    }),
  lookup: z.strictObject({
    ...lookupBase,
    on_delete: z.enum(['clear', 'restrict']).default('clear'),
  }),
  master_detail: z.strictObject({
    ...lookupBase,
    sharing: z.enum(['read_only', 'read_write']).default('read_write'),
    allow_reparenting: flag,
  }),
  external_lookup: empty,
  checkbox: z.strictObject({ default_checked: flag }),
  currency: z
    .strictObject(numericSchema({ length: 16, decimal_places: 0 })) // JPY: no decimals
    .refine(digitsWithinLimit, { message: DIGITS_MESSAGE, path: ['decimal_places'] }),
  date: empty,
  datetime: empty,
  email: z.strictObject({ unique: flag, external_id: flag }),
  geolocation: z.strictObject({
    notation: z.enum(['decimal', 'dms']).default('decimal'),
    decimal_places: z.number().int().min(0).max(FIELD_LIMITS.geolocationMaxDecimals).default(6),
  }),
  number: z
    .strictObject({
      ...numericSchema({ length: 18, decimal_places: 0 }),
      unique: flag,
      external_id: flag,
    })
    .refine(digitsWithinLimit, { message: DIGITS_MESSAGE, path: ['decimal_places'] }),
  percent: z
    .strictObject(numericSchema({ length: 3, decimal_places: 2 }))
    .refine(digitsWithinLimit, { message: DIGITS_MESSAGE, path: ['decimal_places'] }),
  phone: empty,
  picklist: z.strictObject(picklistBase),
  multi_picklist: z.strictObject({ ...picklistBase, visible_lines: visibleLines(4) }),
  text: z
    .strictObject({
      length: z.number().int().min(1).max(FIELD_LIMITS.textMaxLength).default(255),
      unique: flag,
      case_sensitive: flag,
      external_id: flag,
    })
    .refine((v) => v.unique || !v.case_sensitive, {
      message: 'case_sensitive requires unique',
      path: ['case_sensitive'],
    }),
  text_area: empty,
  long_text_area: z.strictObject({
    length: z.number().int().min(1).max(FIELD_LIMITS.longTextMaxLength).default(32_768),
    visible_lines: visibleLines(3),
  }),
  rich_text_area: z.strictObject({
    length: z.number().int().min(1).max(FIELD_LIMITS.longTextMaxLength).default(32_768),
    visible_lines: visibleLines(10),
  }),
  encrypted_text: z.strictObject({
    length: z.number().int().min(1).max(FIELD_LIMITS.encryptedMaxLength).default(175),
    mask_type: z.enum(['all', 'last_four', 'credit_card']).default('all'),
    mask_char: z.enum(['*', 'X']).default('*'),
  }),
  time: empty,
  url: empty,
} as const satisfies Record<FieldTypeKey, z.ZodType>;

export type FieldConfigSchemas = typeof configSchemas;
/** Parsed (defaults applied) settings of one field type. */
export type FieldConfig<K extends FieldTypeKey> = z.output<FieldConfigSchemas[K]>;
/** Settings as entered (defaults optional). */
export type FieldConfigInput<K extends FieldTypeKey> = z.input<FieldConfigSchemas[K]>;

// --- Value schemas that need more than a type check ------------------------------

/** Geolocation value: latitude −90..90, longitude −180..180. */
export const geolocationValueSchema = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

/** Picklist values as entered in the wizard (one per line). */
export const picklistValuesInputSchema = z
  .array(z.string().trim().min(1).max(FIELD_LIMITS.picklistValueMaxLength))
  .min(1)
  .max(FIELD_LIMITS.picklistMaxValues)
  .refine((values) => new Set(values).size === values.length, {
    message: 'picklist values must be unique',
  });

// --- Registry ------------------------------------------------------------------

export interface LocalizedText {
  ja: string;
  en: string;
}

/** How a value is stored in records.data (jsonb). */
export type FieldStorage =
  | 'string'
  | 'number'
  | 'decimal' // canonical decimal string ("12000000", "0.5"): exact up to 18 digits
  | 'boolean'
  | 'date' // 'YYYY-MM-DD'
  | 'datetime' // ISO 8601, UTC
  | 'time' // 'HH:mm:ss.SSS'
  | 'string_array'
  | 'geolocation' // { latitude, longitude }
  | 'record_id'; // uuid of the related record

/** Options shown by the wizard besides the common ones (label, API name, description, help text, track history). */
export type FieldOption =
  | 'required'
  | 'default_value'
  | 'length'
  | 'decimal_places'
  | 'visible_lines'
  | 'unique'
  | 'case_sensitive'
  | 'external_id'
  | 'display_format'
  | 'starting_number'
  | 'generate_for_existing'
  | 'return_type'
  | 'formula'
  | 'blank_handling'
  | 'summarized_object_id'
  | 'relationship_field_id'
  | 'function'
  | 'field_to_aggregate'
  | 'related_object_id'
  | 'related_list_label_ja'
  | 'related_list_label_en'
  | 'on_delete'
  | 'sharing'
  | 'allow_reparenting'
  | 'default_checked'
  | 'notation'
  | 'values'
  | 'restricted'
  | 'sort_alphabetically'
  | 'first_value_default'
  | 'mask_type'
  | 'mask_char';

export interface FieldTypeDefinition<K extends FieldTypeKey = FieldTypeKey> {
  key: K;
  label: LocalizedText;
  description: LocalizedText;
  storage: FieldStorage;
  /** Value is computed by the system (auto number, formula, roll-up). */
  readOnly: boolean;
  /** Always required (master-detail). */
  alwaysRequired: boolean;
  /** Shown in the type list but cannot be chosen. */
  disabled: boolean;
  disabledReason?: LocalizedText;
  /** Extra rules enforced by the metadata service (not expressible in configSchema). */
  rules: readonly string[];
  options: readonly FieldOption[];
  configSchema: FieldConfigSchemas[K];
}

const COMMON_EDITABLE: readonly FieldOption[] = ['required', 'default_value'];

function def<K extends FieldTypeKey>(
  key: K,
  d: Omit<
    FieldTypeDefinition<K>,
    'key' | 'configSchema' | 'readOnly' | 'alwaysRequired' | 'disabled' | 'rules'
  > &
    Partial<Pick<FieldTypeDefinition<K>, 'readOnly' | 'alwaysRequired' | 'disabled' | 'rules'>>,
): FieldTypeDefinition<K> {
  return {
    key,
    readOnly: false,
    alwaysRequired: false,
    disabled: false,
    rules: [],
    ...d,
    configSchema: configSchemas[key],
  };
}

export const FIELD_TYPES: { readonly [K in FieldTypeKey]: FieldTypeDefinition<K> } = {
  auto_number: def('auto_number', {
    label: { ja: '自動採番', en: 'Auto Number' },
    description: {
      ja: 'レコードごとに自動で連番を付けます。表示形式に {0000} や {YYYY}{MM}{DD} を使えます。',
      en: 'A system-generated sequence number. Use {0000} and {YYYY}{MM}{DD} in the display format.',
    },
    storage: 'string',
    readOnly: true,
    options: ['display_format', 'starting_number', 'generate_for_existing', 'external_id'],
  }),
  formula: def('formula', {
    label: { ja: '数式', en: 'Formula' },
    description: {
      ja: '数式から値を計算する参照専用の項目です。',
      en: 'A read-only field whose value is calculated from a formula expression.',
    },
    storage: 'string', // depends on return_type; computed, not stored
    readOnly: true,
    options: ['return_type', 'formula', 'decimal_places', 'blank_handling'],
  }),
  roll_up_summary: def('roll_up_summary', {
    label: { ja: '積み上げ集計', en: 'Roll-Up Summary' },
    description: {
      ja: '主従関係の子レコードの件数・合計・最小値・最大値を表示します。',
      en: 'Shows the COUNT, SUM, MIN or MAX of the detail records in a master-detail relationship.',
    },
    storage: 'number',
    readOnly: true,
    rules: ['only on the master object of a master-detail relationship'],
    options: ['summarized_object_id', 'relationship_field_id', 'function', 'field_to_aggregate'],
  }),
  lookup: def('lookup', {
    label: { ja: '参照関係', en: 'Lookup Relationship' },
    description: {
      ja: '別のオブジェクトのレコードにリンクします。',
      en: 'Links this object to another object.',
    },
    storage: 'record_id',
    options: [
      'required',
      'related_object_id',
      'related_list_label_ja',
      'related_list_label_en',
      'on_delete',
    ],
  }),
  master_detail: def('master_detail', {
    label: { ja: '主従関係', en: 'Master-Detail Relationship' },
    description: {
      ja: '親子関係を作成します。親を削除すると子も削除されます。',
      en: 'A parent-child relationship: deleting the master deletes its details.',
    },
    storage: 'record_id',
    alwaysRequired: true,
    rules: ['custom objects only', 'at most 2 per object', 'cascade delete'],
    options: [
      'related_object_id',
      'related_list_label_ja',
      'related_list_label_en',
      'sharing',
      'allow_reparenting',
    ],
  }),
  external_lookup: def('external_lookup', {
    label: { ja: '外部参照関係', en: 'External Lookup Relationship' },
    description: {
      ja: '外部オブジェクトのレコードにリンクします。',
      en: 'Links this object to an external object.',
    },
    storage: 'string',
    disabled: true,
    disabledReason: {
      ja: '外部オブジェクトが必要です。',
      en: 'Requires an external object.',
    },
    options: [],
  }),
  checkbox: def('checkbox', {
    label: { ja: 'チェックボックス', en: 'Checkbox' },
    description: { ja: 'オン/オフの値を保存します。', en: 'A true (checked) or false value.' },
    storage: 'boolean',
    options: ['default_checked'],
  }),
  currency: def('currency', {
    label: { ja: '通貨', en: 'Currency' },
    description: {
      ja: '金額を入力します (既定は JPY、小数なし)。',
      en: 'A money amount (JPY by default, no decimals).',
    },
    storage: 'decimal',
    options: [...COMMON_EDITABLE, 'length', 'decimal_places'],
  }),
  date: def('date', {
    label: { ja: '日付', en: 'Date' },
    description: { ja: '日付を入力します。', en: 'A calendar date.' },
    storage: 'date',
    options: COMMON_EDITABLE,
  }),
  datetime: def('datetime', {
    label: { ja: '日付/時間', en: 'Date/Time' },
    description: {
      ja: '日付と時刻を入力します (UTC で保存、Asia/Tokyo で表示)。',
      en: 'A date and time (stored in UTC, shown in Asia/Tokyo).',
    },
    storage: 'datetime',
    options: COMMON_EDITABLE,
  }),
  email: def('email', {
    label: { ja: 'メール', en: 'Email' },
    description: {
      ja: 'メールアドレスを入力します (形式をチェックします)。',
      en: 'An email address (format is checked).',
    },
    storage: 'string',
    options: [...COMMON_EDITABLE, 'unique', 'external_id'],
  }),
  geolocation: def('geolocation', {
    label: { ja: '地理位置情報', en: 'Geolocation' },
    description: {
      ja: '緯度 (−90〜90) と経度 (−180〜180) を保存します。',
      en: 'A latitude (−90 to 90) and longitude (−180 to 180).',
    },
    storage: 'geolocation',
    options: ['required', 'notation', 'decimal_places'],
  }),
  number: def('number', {
    label: { ja: '数値', en: 'Number' },
    description: { ja: '数値を入力します。', en: 'A number.' },
    storage: 'decimal',
    options: [...COMMON_EDITABLE, 'length', 'decimal_places', 'unique', 'external_id'],
  }),
  percent: def('percent', {
    label: { ja: 'パーセント', en: 'Percent' },
    description: {
      ja: 'パーセント値を入力します (例: 10 は 10%)。',
      en: 'A percentage (e.g. 10 means 10%).',
    },
    storage: 'decimal',
    options: [...COMMON_EDITABLE, 'length', 'decimal_places'],
  }),
  phone: def('phone', {
    label: { ja: '電話', en: 'Phone' },
    description: { ja: '電話番号を入力します。', en: 'A phone number.' },
    storage: 'string',
    options: COMMON_EDITABLE,
  }),
  picklist: def('picklist', {
    label: { ja: '選択リスト', en: 'Picklist' },
    description: {
      ja: '定義済みのリストから 1 つ選択します。',
      en: 'Select one value from a list you define.',
    },
    storage: 'string', // the value's api_name, never its label
    options: ['required', 'values', 'restricted', 'sort_alphabetically', 'first_value_default'],
  }),
  multi_picklist: def('multi_picklist', {
    label: { ja: '選択リスト (複数選択)', en: 'Picklist (Multi-Select)' },
    description: {
      ja: '定義済みのリストから複数選択します。',
      en: 'Select one or more values from a list you define.',
    },
    storage: 'string_array', // api_names, never labels
    options: [
      'required',
      'values',
      'restricted',
      'sort_alphabetically',
      'first_value_default',
      'visible_lines',
    ],
  }),
  text: def('text', {
    label: { ja: 'テキスト', en: 'Text' },
    description: {
      ja: '1〜255 文字のテキストを入力します。',
      en: 'Up to 255 characters of text.',
    },
    storage: 'string',
    options: [...COMMON_EDITABLE, 'length', 'unique', 'case_sensitive', 'external_id'],
  }),
  text_area: def('text_area', {
    label: { ja: 'テキストエリア', en: 'Text Area' },
    description: {
      ja: '最大 255 文字の複数行テキストを入力します。',
      en: 'Up to 255 characters on multiple lines.',
    },
    storage: 'string',
    options: COMMON_EDITABLE,
  }),
  long_text_area: def('long_text_area', {
    label: { ja: 'ロングテキストエリア', en: 'Text Area (Long)' },
    description: {
      ja: '最大 131,072 文字の複数行テキストを入力します。',
      en: 'Up to 131,072 characters on multiple lines.',
    },
    storage: 'string',
    options: ['required', 'default_value', 'length', 'visible_lines'],
  }),
  rich_text_area: def('rich_text_area', {
    label: { ja: 'リッチテキストエリア', en: 'Text Area (Rich)' },
    description: {
      ja: '書式付きテキストを入力します (保存時に HTML をサニタイズします)。',
      en: 'Formatted text (HTML is sanitized on save).',
    },
    storage: 'string',
    options: ['required', 'length', 'visible_lines'],
  }),
  encrypted_text: def('encrypted_text', {
    label: { ja: 'テキスト (暗号化)', en: 'Text (Encrypted)' },
    description: {
      ja: '暗号化して保存し、マスクして表示します (最大 175 文字)。',
      en: 'Stored encrypted and shown masked (up to 175 characters).',
    },
    storage: 'string',
    options: ['required', 'length', 'mask_type', 'mask_char'],
  }),
  time: def('time', {
    label: { ja: '時間', en: 'Time' },
    description: { ja: '時刻を入力します。', en: 'A time of day.' },
    storage: 'time',
    options: COMMON_EDITABLE,
  }),
  url: def('url', {
    label: { ja: 'URL', en: 'URL' },
    description: {
      ja: 'Web アドレスを入力します (リンクとして表示)。',
      en: 'A web address, shown as a link.',
    },
    storage: 'string',
    options: COMMON_EDITABLE,
  }),
};

export function getFieldType<K extends FieldTypeKey>(key: K): FieldTypeDefinition<K> {
  return FIELD_TYPES[key];
}

/** Validates settings for a type and fills in defaults. Throws a ZodError when invalid. */
export function parseFieldConfig<K extends FieldTypeKey>(
  type: K,
  settings: unknown,
): FieldConfig<K> {
  return configSchemas[type].parse(settings ?? {}) as FieldConfig<K>;
}

export function safeParseFieldConfig<K extends FieldTypeKey>(type: K, settings: unknown) {
  return configSchemas[type].safeParse(settings ?? {});
}

/** Settings stored in their own field_definitions columns (not in config jsonb). */
export const FIELD_COLUMN_SETTINGS = [
  'length',
  'decimal_places',
  'visible_lines',
  'unique',
  'case_sensitive',
  'external_id',
] as const;

export interface FieldColumnSettings {
  length: number | null;
  decimal_places: number | null;
  visible_lines: number | null;
  unique: boolean;
  case_sensitive: boolean;
  external_id: boolean;
}

/** Splits parsed settings into field_definitions columns and the config jsonb. */
export function splitFieldSettings(settings: Record<string, unknown>): {
  columns: FieldColumnSettings;
  config: Record<string, unknown>;
} {
  const config: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(settings)) {
    if (!(FIELD_COLUMN_SETTINGS as readonly string[]).includes(k)) config[k] = v;
  }
  const num = (k: string) => (typeof settings[k] === 'number' ? settings[k] : null);
  return {
    columns: {
      length: num('length'),
      decimal_places: num('decimal_places'),
      visible_lines: num('visible_lines'),
      unique: settings.unique === true,
      case_sensitive: settings.case_sensitive === true,
      external_id: settings.external_id === true,
    },
    config,
  };
}

/**
 * The reverse of splitFieldSettings(): the settings of a stored field (config
 * jsonb + the column settings its type offers), ready to be merged with a
 * change and validated again with parseFieldConfig().
 */
export function joinFieldSettings(
  type: FieldTypeKey,
  columns: FieldColumnSettings,
  config: Record<string, unknown>,
): Record<string, unknown> {
  const options: readonly string[] = FIELD_TYPES[type].options;
  const settings: Record<string, unknown> = { ...config };
  for (const key of FIELD_COLUMN_SETTINGS) {
    if (!options.includes(key)) continue;
    const value = columns[key];
    if (value !== null) settings[key] = value;
  }
  return settings;
}

/** Field types whose values are numbers that roll-up SUM / MIN / MAX can aggregate. */
export const NUMERIC_FIELD_TYPES: readonly FieldTypeKey[] = ['number', 'currency', 'percent'];

/** The numeric types a roll-up summary value is shown as. */
export type RollUpResultType = 'number' | 'currency' | 'percent';

/**
 * How a roll-up summary value is shown: COUNT is a whole number; SUM / MIN /
 * MAX take the type of the aggregated field (currency stays currency, a
 * percent stays a percent, like Salesforce). Null when the aggregated field
 * is not numeric (an invalid definition).
 */
export function rollUpResultType(
  fn: RollUpFunction,
  aggregatedType: FieldTypeKey | null,
): RollUpResultType | null {
  if (fn === 'COUNT') return 'number';
  return aggregatedType === 'number' ||
    aggregatedType === 'currency' ||
    aggregatedType === 'percent'
    ? aggregatedType
    : null;
}

/** Picklist types (values in picklist_values). */
export const PICKLIST_FIELD_TYPES: readonly FieldTypeKey[] = ['picklist', 'multi_picklist'];
