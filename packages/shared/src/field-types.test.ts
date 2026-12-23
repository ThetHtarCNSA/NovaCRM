import { describe, expect, it } from 'vitest';
import {
  autoNumberFormatError,
  formatAutoNumber,
  FIELD_TYPE_KEYS,
  FIELD_TYPES,
  type FieldTypeKey,
  geolocationValueSchema,
  getFieldType,
  isCustomApiName,
  isFieldTypeKey,
  parseFieldConfig,
  picklistValuesInputSchema,
  rollUpResultType,
  safeParseFieldConfig,
  splitFieldSettings,
} from './field-types';

const RELATED_ID = '0193f0a4-6c1e-7a3b-9d2e-1f2a3b4c5d6e';

/** For every type: settings that must parse, and settings that must be rejected. */
const CASES: Record<FieldTypeKey, { valid: unknown[]; invalid: unknown[] }> = {
  auto_number: {
    valid: [
      { display_format: 'A-{0000}' },
      { display_format: '{YYYY}{MM}{DD}-{000}', starting_number: 100 },
      { display_format: '{YY}-{0}', generate_for_existing: true, external_id: true },
      { display_format: `X{${'0'.repeat(10)}}` },
    ],
    invalid: [
      {}, // display format is required
      { display_format: 'A-0000' }, // no {0…}
      { display_format: '{0000}-{00}' }, // two number placeholders
      { display_format: '{ABC}-{000}' }, // unknown token
      { display_format: 'A-{000' }, // unbalanced
      { display_format: `{${'0'.repeat(11)}}` }, // too many digits
      { display_format: 'A-{0000}', starting_number: -1 },
      { display_format: 'A-{0000}', starting_number: 1.5 },
      { display_format: 'A-{0000}', color: 'red' }, // unknown key
    ],
  },
  formula: {
    valid: [
      { return_type: 'number', formula: 'Amount__c * 2', decimal_places: 2 },
      { return_type: 'text', formula: 'UPPER(Name)', blank_handling: 'blank' },
      { return_type: 'checkbox', formula: 'Amount__c > 0' },
    ],
    invalid: [
      { return_type: 'number' }, // formula required
      { return_type: 'number', formula: '   ' },
      { return_type: 'blob', formula: '1' },
      { return_type: 'text', formula: '"a"', decimal_places: 2 }, // decimals on text
      { return_type: 'number', formula: '1', decimal_places: 19 },
      { return_type: 'number', formula: 'x'.repeat(3901) },
      { return_type: 'number', formula: '1', blank_handling: 'null' },
    ],
  },
  roll_up_summary: {
    valid: [
      { summarized_object_id: RELATED_ID, function: 'COUNT' },
      { summarized_object_id: RELATED_ID, function: 'SUM', field_to_aggregate: 'Amount__c' },
      { summarized_object_id: RELATED_ID, function: 'MAX', field_to_aggregate: 'CloseDate' },
      { summarized_object_id: RELATED_ID, relationship_field_id: RELATED_ID, function: 'COUNT' },
    ],
    invalid: [
      { summarized_object_id: RELATED_ID, function: 'AVG', field_to_aggregate: 'Amount__c' },
      { summarized_object_id: RELATED_ID, function: 'SUM' }, // field missing
      { summarized_object_id: RELATED_ID, function: 'COUNT', field_to_aggregate: 'Amount__c' },
      { summarized_object_id: 'not-a-uuid', function: 'COUNT' },
      { summarized_object_id: RELATED_ID, function: 'MIN', field_to_aggregate: '1bad' },
      { summarized_object_id: RELATED_ID, relationship_field_id: 'x', function: 'COUNT' },
    ],
  },
  lookup: {
    valid: [
      { related_object_id: RELATED_ID },
      {
        related_object_id: RELATED_ID,
        related_list_label_ja: '取引先責任者',
        related_list_label_en: 'Contacts',
        on_delete: 'restrict',
      },
    ],
    invalid: [
      {},
      { related_object_id: RELATED_ID, on_delete: 'cascade' }, // cascade = master-detail only
      { related_object_id: RELATED_ID, related_list_label_en: '' },
      { related_object_id: RELATED_ID, sharing: 'read_only' },
    ],
  },
  master_detail: {
    valid: [
      { related_object_id: RELATED_ID },
      { related_object_id: RELATED_ID, sharing: 'read_only', allow_reparenting: true },
    ],
    invalid: [
      {},
      { related_object_id: RELATED_ID, sharing: 'full' },
      { related_object_id: RELATED_ID, on_delete: 'clear' },
      { related_object_id: RELATED_ID, allow_reparenting: 'yes' },
    ],
  },
  external_lookup: {
    valid: [{}],
    invalid: [{ related_object_id: RELATED_ID }],
  },
  checkbox: {
    valid: [{}, { default_checked: true }],
    invalid: [{ default_checked: 'true' }, { length: 1 }],
  },
  currency: {
    valid: [{}, { length: 16, decimal_places: 2 }, { length: 1, decimal_places: 17 }],
    invalid: [
      { length: 17, decimal_places: 2 }, // 19 > 18
      { length: 0 },
      { length: 19, decimal_places: 0 },
      { decimal_places: -1 },
      { length: 10.5 },
    ],
  },
  date: { valid: [{}], invalid: [{ length: 10 }] },
  datetime: { valid: [{}], invalid: [{ format: 'iso' }] },
  email: {
    valid: [{}, { unique: true, external_id: true }],
    invalid: [{ unique: 1 }, { length: 80 }],
  },
  geolocation: {
    valid: [{}, { notation: 'dms', decimal_places: 0 }, { decimal_places: 15 }],
    invalid: [{ notation: 'utm' }, { decimal_places: 16 }, { decimal_places: -1 }],
  },
  number: {
    valid: [
      {},
      { length: 18, decimal_places: 0 },
      { length: 8, decimal_places: 2, unique: true, external_id: true },
    ],
    invalid: [
      { length: 18, decimal_places: 1 },
      { length: 10, decimal_places: 9 },
      { length: 0, decimal_places: 0 },
      { case_sensitive: true },
    ],
  },
  percent: {
    valid: [{}, { length: 3, decimal_places: 0 }, { length: 16, decimal_places: 2 }],
    invalid: [{ length: 16, decimal_places: 3 }, { length: 19 }, { unique: true }],
  },
  phone: { valid: [{}], invalid: [{ length: 40 }] },
  picklist: {
    valid: [{}, { restricted: false, sort_alphabetically: true, first_value_default: true }],
    invalid: [{ restricted: 'yes' }, { visible_lines: 4 }],
  },
  multi_picklist: {
    valid: [{}, { visible_lines: 1 }, { visible_lines: 50, restricted: false }],
    invalid: [{ visible_lines: 0 }, { visible_lines: 51 }, { visible_lines: 2.5 }],
  },
  text: {
    valid: [
      {},
      { length: 1 },
      { length: 255, unique: true, case_sensitive: true, external_id: true },
    ],
    invalid: [
      { length: 0 },
      { length: 256 },
      { case_sensitive: true }, // without unique
      { length: '80' },
    ],
  },
  text_area: { valid: [{}], invalid: [{ length: 255 }] },
  long_text_area: {
    valid: [{}, { length: 131_072, visible_lines: 50 }, { length: 1, visible_lines: 1 }],
    invalid: [{ length: 131_073 }, { visible_lines: 0 }, { visible_lines: 51 }],
  },
  rich_text_area: {
    valid: [{}, { length: 131_072, visible_lines: 25 }],
    invalid: [{ length: 131_073 }, { length: 0 }, { visible_lines: 51 }],
  },
  encrypted_text: {
    valid: [
      {},
      { length: 175, mask_type: 'last_four', mask_char: 'X' },
      { length: 16, mask_type: 'credit_card' },
    ],
    invalid: [
      { length: 176 },
      { length: 0 },
      { mask_type: 'first_four' },
      { mask_char: '#' },
      { unique: true },
    ],
  },
  time: { valid: [{}], invalid: [{ precision: 3 }] },
  url: { valid: [{}], invalid: [{ length: 255 }] },
};

describe('field type keys', () => {
  it('defines exactly 24 unique types', () => {
    expect(FIELD_TYPE_KEYS).toHaveLength(24);
    expect(new Set(FIELD_TYPE_KEYS).size).toBe(24);
  });

  it('accepts known keys and rejects unknown ones', () => {
    expect(isFieldTypeKey('text')).toBe(true);
    expect(isFieldTypeKey('master_detail')).toBe(true);
    expect(isFieldTypeKey('blob')).toBe(false);
    expect(isFieldTypeKey(42)).toBe(false);
  });
});

describe('field type registry', () => {
  it('has one complete definition per key', () => {
    expect(Object.keys(FIELD_TYPES).sort()).toEqual([...FIELD_TYPE_KEYS].sort());
    for (const key of FIELD_TYPE_KEYS) {
      const t = getFieldType(key);
      expect(t.key).toBe(key);
      expect(t.label.ja.length, key).toBeGreaterThan(0);
      expect(t.label.en.length, key).toBeGreaterThan(0);
      expect(t.description.ja.length, key).toBeGreaterThan(0);
      expect(t.description.en.length, key).toBeGreaterThan(0);
    }
  });

  it('lists every config setting as an option of its type', () => {
    for (const key of FIELD_TYPE_KEYS) {
      const t = getFieldType(key);
      const defaults = safeParseFieldConfig(key, CASES[key].valid[0]);
      expect(defaults.success, key).toBe(true);
      for (const setting of Object.keys(defaults.data as object)) {
        expect(t.options, `${key}.${setting}`).toContain(setting);
      }
    }
  });

  it('marks computed, always-required and disabled types', () => {
    const readOnly = FIELD_TYPE_KEYS.filter((k) => FIELD_TYPES[k].readOnly);
    expect(readOnly.sort()).toEqual(['auto_number', 'formula', 'roll_up_summary']);
    expect(FIELD_TYPE_KEYS.filter((k) => FIELD_TYPES[k].alwaysRequired)).toEqual(['master_detail']);
    expect(FIELD_TYPE_KEYS.filter((k) => FIELD_TYPES[k].disabled)).toEqual(['external_lookup']);
    expect(FIELD_TYPES.external_lookup.disabledReason?.ja).toBeTruthy();
    expect(FIELD_TYPES.external_lookup.disabledReason?.en).toBeTruthy();
  });

  it('stores picklist values as api names (strings / string arrays)', () => {
    expect(FIELD_TYPES.picklist.storage).toBe('string');
    expect(FIELD_TYPES.multi_picklist.storage).toBe('string_array');
    expect(FIELD_TYPES.lookup.storage).toBe('record_id');
  });
});

describe.each(FIELD_TYPE_KEYS)('config schema: %s', (key) => {
  it.each(CASES[key].valid.map((v) => [JSON.stringify(v), v]))('accepts %s', (_, settings) => {
    const result = safeParseFieldConfig(key, settings);
    expect(result.error?.issues).toBeUndefined();
  });

  it.each(CASES[key].invalid.map((v) => [JSON.stringify(v), v]))('rejects %s', (_, settings) => {
    expect(safeParseFieldConfig(key, settings).success).toBe(false);
  });
});

describe('defaults', () => {
  it('fills in type defaults', () => {
    expect(parseFieldConfig('text', {})).toEqual({
      length: 255,
      unique: false,
      case_sensitive: false,
      external_id: false,
    });
    expect(parseFieldConfig('currency', undefined)).toEqual({ length: 16, decimal_places: 0 });
    expect(parseFieldConfig('lookup', { related_object_id: RELATED_ID }).on_delete).toBe('clear');
    expect(parseFieldConfig('picklist', {}).restricted).toBe(true);
    expect(parseFieldConfig('encrypted_text', {})).toEqual({
      length: 175,
      mask_type: 'all',
      mask_char: '*',
    });
  });

  it('throws on invalid settings', () => {
    expect(() => parseFieldConfig('text', { length: 300 })).toThrow();
  });
});

describe('autoNumberFormatError', () => {
  it('explains what is wrong', () => {
    expect(autoNumberFormatError('A-{0000}')).toBeNull();
    expect(autoNumberFormatError('A-0000')).toMatch(/exactly one/);
    expect(autoNumberFormatError('{Q}{0}')).toMatch(/unknown token/);
    expect(autoNumberFormatError('')).toMatch(/1–80/);
  });
});

describe('isCustomApiName', () => {
  it('requires a literal "__c" suffix (no wildcard matching)', () => {
    expect(isCustomApiName('Region__c')).toBe(true);
    expect(isCustomApiName('Description')).toBe(false);
    expect(isCustomApiName('Desc_c')).toBe(false);
    expect(isCustomApiName('Name')).toBe(false);
  });
});

describe('value schemas', () => {
  it('geolocation: latitude −90..90, longitude −180..180', () => {
    expect(geolocationValueSchema.safeParse({ latitude: 35.68, longitude: 139.76 }).success).toBe(
      true,
    );
    expect(geolocationValueSchema.safeParse({ latitude: -90, longitude: 180 }).success).toBe(true);
    expect(geolocationValueSchema.safeParse({ latitude: 90.1, longitude: 0 }).success).toBe(false);
    expect(geolocationValueSchema.safeParse({ latitude: 0, longitude: -180.1 }).success).toBe(
      false,
    );
  });

  it('picklist values: 1–1000 unique, non-empty values', () => {
    expect(picklistValuesInputSchema.safeParse(['見込み', '評価']).success).toBe(true);
    expect(picklistValuesInputSchema.safeParse([]).success).toBe(false);
    expect(picklistValuesInputSchema.safeParse(['A', 'A']).success).toBe(false);
    expect(picklistValuesInputSchema.safeParse(['A', ' ']).success).toBe(false);
  });
});

describe('splitFieldSettings', () => {
  it('separates column settings from config jsonb', () => {
    const { columns, config } = splitFieldSettings(
      parseFieldConfig('multi_picklist', { visible_lines: 6 }),
    );
    expect(columns).toEqual({
      length: null,
      decimal_places: null,
      visible_lines: 6,
      unique: false,
      case_sensitive: false,
      external_id: false,
    });
    expect(config).toEqual({
      restricted: true,
      sort_alphabetically: false,
      first_value_default: false,
    });
  });

  it('keeps lookup settings in config', () => {
    const { columns, config } = splitFieldSettings(
      parseFieldConfig('lookup', { related_object_id: RELATED_ID }),
    );
    expect(columns.length).toBeNull();
    expect(config).toEqual({ related_object_id: RELATED_ID, on_delete: 'clear' });
  });
});

describe('formatAutoNumber', () => {
  // 2026-12-31 20:00 UTC is already 2027-01-01 in Tokyo.
  const newYearInTokyo = new Date('2026-12-31T20:00:00Z');

  it('pads the number to the placeholder width', () => {
    expect(formatAutoNumber('A-{0000}', 1)).toBe('A-0001');
    expect(formatAutoNumber('A-{0000}', 0)).toBe('A-0000');
    expect(formatAutoNumber('{0}', 42)).toBe('42');
  });

  it('shows longer numbers in full', () => {
    expect(formatAutoNumber('A-{00}', 12345)).toBe('A-12345');
  });

  it('fills date tokens in Asia/Tokyo by default', () => {
    expect(formatAutoNumber('INV-{YYYY}{MM}{DD}-{000}', 7, newYearInTokyo)).toBe(
      'INV-20270101-007',
    );
    expect(formatAutoNumber('{YY}-{MM}-{0}', 3, newYearInTokyo)).toBe('27-01-3');
  });

  it('uses another time zone when given', () => {
    expect(formatAutoNumber('{YYYY}{MM}{DD}-{0}', 1, newYearInTokyo, 'UTC')).toBe('20261231-1');
  });

  it.each([
    ['no placeholder', 'A-', 1],
    ['unknown token', 'A-{X}-{0}', 1],
    ['negative number', 'A-{0}', -1],
    ['fraction', 'A-{0}', 1.5],
    ['NaN', 'A-{0}', Number.NaN],
  ])('returns null for %s', (_case, format, n) => {
    expect(formatAutoNumber(format, n)).toBeNull();
  });
});

describe('rollUpResultType', () => {
  it('COUNT is a number; SUM / MIN / MAX keep the numeric type of the aggregated field', () => {
    expect(rollUpResultType('COUNT', null)).toBe('number');
    expect(rollUpResultType('SUM', 'currency')).toBe('currency');
    expect(rollUpResultType('MIN', 'number')).toBe('number');
    expect(rollUpResultType('MAX', 'percent')).toBe('percent');
    expect(rollUpResultType('SUM', 'text')).toBeNull();
    expect(rollUpResultType('MAX', null)).toBeNull();
  });
});
