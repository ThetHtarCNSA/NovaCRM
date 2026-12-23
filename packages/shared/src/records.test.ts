import { describe, expect, it } from 'vitest';
import { FIELD_TYPE_KEYS, type FieldTypeKey } from './field-types';
import {
  pickListColumns,
  decimalDigits,
  defaultFieldValue,
  formatFieldValue,
  formulaResultValue,
  formatUserName,
  isFilterSupported,
  looksMaskedValue,
  maskEncryptedValue,
  normalizeDecimal,
  normalizeDateTime,
  normalizeTime,
  type RecordFieldMeta,
  type RecordValueResult,
  validateFieldValue,
} from './records';

function meta(type: FieldTypeKey, extra: Partial<RecordFieldMeta> = {}): RecordFieldMeta {
  return {
    apiName: 'F__c',
    type,
    length: null,
    decimalPlaces: null,
    config: {},
    picklistValues: [],
    ...extra,
  };
}

const value = (r: RecordValueResult) => (r.ok ? r.value : `ERR:${r.issue.code}`);
const issue = (r: RecordValueResult) => (r.ok ? null : r.issue);

const STAGES: RecordFieldMeta['picklistValues'] = [
  {
    apiName: 'Prospecting',
    labelJa: '見込み',
    labelEn: 'Prospecting',
    isActive: true,
    isDefault: true,
  },
  { apiName: 'Proposal', labelJa: '提案', labelEn: 'Proposal', isActive: true, isDefault: false },
  { apiName: 'Old', labelJa: '旧', labelEn: 'Old', isActive: false, isDefault: false },
];

describe('normalizeDecimal', () => {
  it('returns canonical decimal strings', () => {
    expect(normalizeDecimal('0012.50')).toBe('12.5');
    expect(normalizeDecimal('-0.000')).toBe('0');
    expect(normalizeDecimal(' +7 ')).toBe('7');
    expect(normalizeDecimal(12_000_000)).toBe('12000000');
    expect(normalizeDecimal(0.25)).toBe('0.25');
    expect(normalizeDecimal('123456789012345678')).toBe('123456789012345678');
  });

  it('refuses non-numbers and numbers that already lost precision', () => {
    for (const bad of ['', 'abc', '1,000', '1e3', '.5', NaN, Infinity, 1e21, 2 ** 60, true, {}]) {
      expect(normalizeDecimal(bad)).toBeNull();
    }
  });

  it('counts digits before and after the point', () => {
    expect(decimalDigits('0.5')).toEqual({ integer: 0, fraction: 1 });
    expect(decimalDigits('-123.45')).toEqual({ integer: 3, fraction: 2 });
  });
});

describe('validateFieldValue', () => {
  it('treats null and undefined as blank for every type (checkbox: false)', () => {
    for (const type of FIELD_TYPE_KEYS) {
      expect(value(validateFieldValue(meta(type), null))).toBe(type === 'checkbox' ? false : null);
      expect(value(validateFieldValue(meta(type), undefined))).toBe(
        type === 'checkbox' ? false : null,
      );
    }
  });

  it('refuses values for computed and unavailable types', () => {
    for (const type of ['auto_number', 'formula', 'roll_up_summary', 'external_lookup'] as const) {
      expect(issue(validateFieldValue(meta(type), 'x'))?.code).toBe('FIELD_READ_ONLY');
    }
  });

  it('text: trims, blank → null, length from the field', () => {
    const f = meta('text', { length: 5 });
    expect(value(validateFieldValue(f, '  abc '))).toBe('abc');
    expect(value(validateFieldValue(f, '   '))).toBeNull();
    expect(issue(validateFieldValue(f, 'abcdef'))).toEqual({
      code: 'FIELD_TOO_LONG',
      params: { max: 5 },
    });
    expect(value(validateFieldValue(f, '日本語テキ'))).toBe('日本語テキ');
    expect(issue(validateFieldValue(f, 12))?.code).toBe('FIELD_INVALID_TYPE');
  });

  it('text areas keep whitespace and line breaks', () => {
    expect(value(validateFieldValue(meta('text_area'), ' a\nb '))).toBe(' a\nb ');
    expect(issue(validateFieldValue(meta('text_area'), 'x'.repeat(256)))?.code).toBe(
      'FIELD_TOO_LONG',
    );
    expect(
      issue(validateFieldValue(meta('long_text_area', { length: 10 }), 'x'.repeat(11))),
    ).toEqual({ code: 'FIELD_TOO_LONG', params: { max: 10 } });
    expect(value(validateFieldValue(meta('rich_text_area', { length: 20 }), '<p>hi</p>'))).toBe(
      '<p>hi</p>',
    );
  });

  it('phone: at most 40 characters', () => {
    expect(value(validateFieldValue(meta('phone'), '03-1234-5678'))).toBe('03-1234-5678');
    expect(issue(validateFieldValue(meta('phone'), '1'.repeat(41)))?.code).toBe('FIELD_TOO_LONG');
  });

  it('email: format check', () => {
    expect(value(validateFieldValue(meta('email'), ' a@example.co.jp '))).toBe('a@example.co.jp');
    expect(issue(validateFieldValue(meta('email'), 'not-an-email'))?.code).toBe(
      'FIELD_INVALID_EMAIL',
    );
  });

  it('url: http(s) only', () => {
    expect(value(validateFieldValue(meta('url'), 'https://example.jp/a?b=1'))).toBe(
      'https://example.jp/a?b=1',
    );
    for (const bad of ['javascript:alert(1)', 'example.jp', 'ftp://x.jp', 'https://']) {
      expect(issue(validateFieldValue(meta('url'), bad))?.code).toBe('FIELD_INVALID_URL');
    }
  });

  it('checkbox: booleans only', () => {
    expect(value(validateFieldValue(meta('checkbox'), true))).toBe(true);
    expect(issue(validateFieldValue(meta('checkbox'), 'true'))?.code).toBe('FIELD_INVALID_TYPE');
  });

  it('number / currency / percent: stored as decimal strings, digits and decimals checked', () => {
    const n = meta('number', { length: 18, decimalPlaces: 0 });
    expect(value(validateFieldValue(n, '123456789012345678'))).toBe('123456789012345678');
    expect(issue(validateFieldValue(n, '1234567890123456789'))).toEqual({
      code: 'FIELD_TOO_MANY_DIGITS',
      params: { max: 18 },
    });
    expect(issue(validateFieldValue(n, '1.5'))).toEqual({
      code: 'FIELD_TOO_MANY_DECIMALS',
      params: { max: 0 },
    });
    expect(value(validateFieldValue(n, '1.000'))).toBe('1');
    expect(issue(validateFieldValue(n, 'abc'))?.code).toBe('FIELD_INVALID_NUMBER');
    expect(value(validateFieldValue(n, ''))).toBeNull();

    const c = meta('currency', { length: 16, decimalPlaces: 2 });
    expect(value(validateFieldValue(c, 12_000_000))).toBe('12000000');
    expect(value(validateFieldValue(c, '-99.95'))).toBe('-99.95');
    expect(issue(validateFieldValue(c, '1.234'))?.code).toBe('FIELD_TOO_MANY_DECIMALS');

    const p = meta('percent', { length: 3, decimalPlaces: 2 });
    expect(value(validateFieldValue(p, 12.5))).toBe('12.5');
    expect(issue(validateFieldValue(p, 1000))?.code).toBe('FIELD_TOO_MANY_DIGITS');
    // 16 integer digits + 2 decimals = 18 digits, exact.
    const wide = meta('currency', { length: 16, decimalPlaces: 2 });
    expect(value(validateFieldValue(wide, '9999999999999999.99'))).toBe('9999999999999999.99');
  });

  it('date: real calendar dates only', () => {
    expect(value(validateFieldValue(meta('date'), '2027-03-31'))).toBe('2027-03-31');
    for (const bad of ['2027-02-30', '2027/03/31', '2027-3-1', 20270331]) {
      expect(issue(validateFieldValue(meta('date'), bad))?.code).toBe('FIELD_INVALID_DATE');
    }
  });

  it('datetime: ISO 8601 with an offset, stored in UTC', () => {
    expect(value(validateFieldValue(meta('datetime'), '2026-12-23T09:00:00+09:00'))).toBe(
      '2026-12-23T00:00:00.000Z',
    );
    expect(normalizeDateTime('2026-12-23T00:00Z')).toBe('2026-12-23T00:00:00.000Z');
    for (const bad of ['2026-12-23T09:00:00', '2026-12-23', 'tomorrow']) {
      expect(issue(validateFieldValue(meta('datetime'), bad))?.code).toBe('FIELD_INVALID_DATETIME');
    }
  });

  it('time: HH:mm[:ss[.SSS]], no time zone', () => {
    expect(value(validateFieldValue(meta('time'), '09:05'))).toBe('09:05:00.000');
    expect(normalizeTime('23:59:59.5')).toBe('23:59:59.500');
    for (const bad of ['24:00', '9:05', '09:60', '09:05+09:00']) {
      expect(issue(validateFieldValue(meta('time'), bad))?.code).toBe('FIELD_INVALID_TIME');
    }
  });

  it('geolocation: latitude −90..90, longitude −180..180', () => {
    const g = meta('geolocation', { decimalPlaces: 3 });
    expect(value(validateFieldValue(g, { latitude: 35.681236, longitude: 139.767125 }))).toEqual({
      latitude: 35.681,
      longitude: 139.767,
    });
    for (const bad of [
      { latitude: 91, longitude: 0 },
      { latitude: 0, longitude: -181 },
      { latitude: '35', longitude: 139 },
      { latitude: 1, longitude: 2, x: 3 },
      [1, 2],
    ]) {
      expect(issue(validateFieldValue(g, bad))?.code).toBe('FIELD_INVALID_GEOLOCATION');
    }
  });

  it('picklist: stores the api_name, restricted, inactive values only kept', () => {
    const f = meta('picklist', { config: { restricted: true }, picklistValues: STAGES });
    expect(value(validateFieldValue(f, 'proposal'))).toBe('Proposal');
    expect(issue(validateFieldValue(f, '提案'))?.code).toBe('FIELD_INVALID_PICKLIST');
    expect(issue(validateFieldValue(f, 'Old'))?.code).toBe('FIELD_INACTIVE_PICKLIST');
    expect(value(validateFieldValue(f, 'Old', { existing: 'Old' }))).toBe('Old');
    const open = meta('picklist', { config: { restricted: false }, picklistValues: STAGES });
    expect(value(validateFieldValue(open, ' Other '))).toBe('Other');
  });

  it('multi-select picklist: array of api_names in defined order, no duplicates', () => {
    const f = meta('multi_picklist', { config: { restricted: true }, picklistValues: STAGES });
    expect(value(validateFieldValue(f, ['Proposal', 'prospecting', 'Proposal']))).toEqual([
      'Prospecting',
      'Proposal',
    ]);
    expect(value(validateFieldValue(f, []))).toBeNull();
    expect(issue(validateFieldValue(f, 'Proposal'))?.code).toBe('FIELD_INVALID_TYPE');
    expect(issue(validateFieldValue(f, ['Nope']))?.code).toBe('FIELD_INVALID_PICKLIST');
    expect(issue(validateFieldValue(f, ['Old']))?.code).toBe('FIELD_INACTIVE_PICKLIST');
    expect(value(validateFieldValue(f, ['Old', 'Proposal'], { existing: ['Old'] }))).toEqual([
      'Proposal',
      'Old',
    ]);
  });

  it('lookup / master-detail: a record id', () => {
    const id = '0194F0C2-1234-7ABC-8DEF-0123456789AB';
    for (const type of ['lookup', 'master_detail'] as const) {
      expect(value(validateFieldValue(meta(type), id))).toBe(id.toLowerCase());
      expect(issue(validateFieldValue(meta(type), 'abc'))?.code).toBe('FIELD_INVALID_REFERENCE');
    }
  });

  it('encrypted text: length, and masked values are refused', () => {
    const f = meta('encrypted_text', {
      length: 20,
      config: { mask_type: 'last_four', mask_char: '*' },
    });
    expect(value(validateFieldValue(f, '1234-5678'))).toBe('1234-5678');
    expect(issue(validateFieldValue(f, 'x'.repeat(21)))?.code).toBe('FIELD_TOO_LONG');
    expect(issue(validateFieldValue(f, '*****5678'))?.code).toBe('FIELD_MASKED_VALUE');
    expect(issue(validateFieldValue(f, '*********'))?.code).toBe('FIELD_MASKED_VALUE');
  });
});

describe('encrypted text masks', () => {
  it('masks by type and character', () => {
    expect(maskEncryptedValue('secret', { mask_type: 'all', mask_char: '*' })).toBe('******');
    expect(maskEncryptedValue('4111111111111111', { mask_type: 'last_four', mask_char: 'X' })).toBe(
      'XXXXXXXXXXXX1111',
    );
    expect(maskEncryptedValue('4111111111111111', { mask_type: 'credit_card' })).toBe(
      '****-****-****-1111',
    );
    // Short values never show their last four.
    expect(maskEncryptedValue('abc', { mask_type: 'last_four' })).toBe('***');
  });

  it('recognises masked values', () => {
    const card = { mask_type: 'credit_card', mask_char: 'X' };
    expect(looksMaskedValue('XXXX-XXXX-XXXX-1111', card)).toBe(true);
    expect(looksMaskedValue('4111-1111-1111-1111', card)).toBe(false);
    expect(looksMaskedValue('ab**', { mask_type: 'all' }, 'abcd')).toBe(false);
    expect(looksMaskedValue('****', { mask_type: 'all' }, 'abcd')).toBe(true);
    expect(looksMaskedValue('Hello', { mask_type: 'all' })).toBe(false);
  });
});

describe('defaultFieldValue', () => {
  it('uses the type-specific default', () => {
    expect(defaultFieldValue(meta('checkbox', { config: { default_checked: true } }), null)).toBe(
      true,
    );
    expect(defaultFieldValue(meta('checkbox'), null)).toBe(false);
    expect(defaultFieldValue(meta('picklist', { picklistValues: STAGES }), null)).toBe(
      'Prospecting',
    );
    expect(defaultFieldValue(meta('multi_picklist', { picklistValues: STAGES }), null)).toEqual([
      'Prospecting',
    ]);
    expect(defaultFieldValue(meta('number', { length: 5, decimalPlaces: 0 }), '0100')).toBe('100');
    expect(defaultFieldValue(meta('text', { length: 3 }), 'toolong')).toBeNull();
    expect(defaultFieldValue(meta('date'), null)).toBeNull();
  });
});

describe('formatFieldValue', () => {
  const ja = { locale: 'ja' as const };
  const en = { locale: 'en' as const };

  it('roll-up summary: shown like the aggregated type (COUNT: whole number)', () => {
    const count = meta('roll_up_summary', { rollUpResultType: 'number', decimalPlaces: 0 });
    expect(formatFieldValue(count, '1234', ja)).toBe('1,234');
    const sum = meta('roll_up_summary', { rollUpResultType: 'currency', decimalPlaces: 0 });
    expect(formatFieldValue(sum, '4200', en)).toBe('¥4,200');
    const max = meta('roll_up_summary', { rollUpResultType: 'percent', decimalPlaces: 1 });
    expect(formatFieldValue(max, '12.5', ja)).toBe('12.5%');
    expect(formatFieldValue(max, null, ja)).toBeNull();
    // An invalid definition (no numeric result type) shows nothing.
    expect(formatFieldValue(meta('roll_up_summary'), '3', ja)).toBeNull();
  });

  it('currency, number and percent (exact up to 18 digits)', () => {
    const c = meta('currency', { decimalPlaces: 0 });
    expect(formatFieldValue(c, '12000000', ja)).toBe('¥12,000,000');
    expect(formatFieldValue(c, '12000000', en)).toBe('¥12,000,000');
    expect(formatFieldValue(meta('number', { decimalPlaces: 0 }), '123456789012345678', en)).toBe(
      '123,456,789,012,345,678',
    );
    expect(formatFieldValue(meta('number', { decimalPlaces: 2 }), '1.5', ja)).toBe('1.50');
    expect(formatFieldValue(meta('percent', { decimalPlaces: 0 }), '10', ja)).toBe('10%');
  });

  it('dates and times are not shifted; date/times use the time zone', () => {
    expect(formatFieldValue(meta('date'), '2027-03-31', ja)).toBe('2027/03/31');
    expect(formatFieldValue(meta('date'), '2027-03-31', en)).toBe('03/31/2027');
    expect(formatFieldValue(meta('time'), '23:30:00.000', ja)).toBe('23:30');
    expect(formatFieldValue(meta('time'), '00:05:00.000', en)).toBe('12:05 AM');
    // 2026-12-23 20:00 UTC = 2026-12-24 05:00 in Tokyo.
    expect(formatFieldValue(meta('datetime'), '2026-12-23T20:00:00.000Z', ja)).toBe(
      '2026/12/24 05:00',
    );
    expect(
      formatFieldValue(meta('datetime'), '2026-12-23T20:00:00.000Z', {
        locale: 'en',
        timeZone: 'UTC',
      }),
    ).toBe('12/23/2026, 08:00 PM');
  });

  it('picklist labels in the locale (inactive values too)', () => {
    const f = meta('picklist', { picklistValues: STAGES });
    expect(formatFieldValue(f, 'Proposal', ja)).toBe('提案');
    expect(formatFieldValue(f, 'Old', en)).toBe('Old');
    expect(formatFieldValue(f, 'Unknown', ja)).toBe('Unknown');
    const m = meta('multi_picklist', { picklistValues: STAGES });
    expect(formatFieldValue(m, ['Prospecting', 'Proposal'], ja)).toBe('見込み; 提案');
  });

  it('checkbox, geolocation, text; computed and lookup values are left to the API', () => {
    expect(formatFieldValue(meta('checkbox'), true, ja)).toBe('はい');
    expect(formatFieldValue(meta('checkbox'), false, en)).toBe('No');
    const g = { latitude: 35.5, longitude: -139.25 };
    expect(formatFieldValue(meta('geolocation', { decimalPlaces: 2 }), g, ja)).toBe(
      '35.50, -139.25',
    );
    expect(formatFieldValue(meta('geolocation', { config: { notation: 'dms' } }), g, ja)).toBe(
      `35°30'0.00"N 139°15'0.00"W`,
    );
    expect(formatFieldValue(meta('text'), 'abc', ja)).toBe('abc');
    expect(formatFieldValue(meta('formula'), 'x', ja)).toBeNull();
    expect(formatFieldValue(meta('lookup'), 'x', ja)).toBeNull();
    expect(formatFieldValue(meta('text'), null, ja)).toBeNull();
  });

  it('user names', () => {
    expect(formatUserName({ lastName: '山田', firstName: '太郎' }, 'ja')).toBe('山田 太郎');
    expect(formatUserName({ lastName: 'Yamada', firstName: 'Taro' }, 'en')).toBe('Taro Yamada');
    expect(formatUserName({ lastName: 'admin', firstName: null }, 'en')).toBe('admin');
  });
});

describe('isFilterSupported', () => {
  it('matches operators to types', () => {
    expect(isFilterSupported('text', 'contains')).toBe(true);
    expect(isFilterSupported('number', 'contains')).toBe(false);
    expect(isFilterSupported('currency', 'gte')).toBe(true);
    expect(isFilterSupported('picklist', 'eq')).toBe(true);
    expect(isFilterSupported('encrypted_text', 'eq')).toBe(false);
    expect(isFilterSupported('rich_text_area', 'contains')).toBe(false);
    expect(isFilterSupported('roll_up_summary', 'gte')).toBe(true);
    expect(isFilterSupported('roll_up_summary', 'contains')).toBe(false);
  });
});

describe('pickListColumns', () => {
  const f = (
    apiName: string,
    type: FieldTypeKey,
    layoutOrder: number | null,
    isNameField = false,
  ) => ({
    apiName,
    type,
    layoutOrder,
    isNameField,
  });

  it('puts the record name first, then layout fields in layout order', () => {
    expect(
      pickListColumns([
        f('B__c', 'number', 2),
        f('A__c', 'text', 1),
        f('Name', 'text', 3, true),
        f('Off__c', 'text', null),
      ]),
    ).toEqual(['Name', 'A__c', 'B__c']);
  });

  it('skips multi-line text and keeps at most 6 columns', () => {
    const fields = [
      f('Name', 'auto_number', 0, true),
      f('Area__c', 'text_area', 1),
      f('Long__c', 'long_text_area', 2),
      f('Rich__c', 'rich_text_area', 3),
      ...['C1', 'C2', 'C3', 'C4', 'C5', 'C6'].map((n, i) => f(`${n}__c`, 'email', 10 + i)),
    ];
    expect(pickListColumns(fields)).toEqual(['Name', 'C1__c', 'C2__c', 'C3__c', 'C4__c', 'C5__c']);
  });

  it('works without a visible record name', () => {
    expect(pickListColumns([f('X__c', 'url', 0)])).toEqual(['X__c']);
  });
});

describe('formula values (Milestone 5-C)', () => {
  const formula = (returnType: string, decimalPlaces: number | null = null) =>
    meta('formula', { decimalPlaces, config: { return_type: returnType } });
  const ja = { locale: 'ja' as const };
  const en = { locale: 'en' as const };

  it('are shown like a field of the return type', () => {
    expect(formatFieldValue(formula('currency'), '1234', ja)).toBe('¥1,234');
    expect(formatFieldValue(formula('number'), '3', ja)).toBe('3.00');
    expect(formatFieldValue(formula('number', 0), '3', ja)).toBe('3');
    expect(formatFieldValue(formula('percent'), '12.5', ja)).toBe('12.50%');
    expect(formatFieldValue(formula('date'), '2027-03-31', ja)).toBe('2027/03/31');
    expect(formatFieldValue(formula('date'), '2027-03-31', en)).toBe('03/31/2027');
    expect(formatFieldValue(formula('checkbox'), true, ja)).toBe('はい');
    expect(formatFieldValue(formula('checkbox'), false, en)).toBe('No');
    expect(formatFieldValue(formula('time'), '09:05:00.000', ja)).toBe('09:05');
    expect(formatFieldValue(formula('text'), 'abc', ja)).toBe('abc');
    expect(
      formatFieldValue(formula('datetime'), '2026-12-21T15:30:00.000Z', {
        locale: 'ja',
        timeZone: 'Asia/Tokyo',
      }),
    ).toBe('2026/12/22 00:30');
  });

  it('display rounding is half up (1.005 → 1.01)', () => {
    expect(formatFieldValue(formula('number', 2), '1.005', ja)).toBe('1.01');
    expect(formatFieldValue(formula('number', 2), '-1.005', ja)).toBe('-1.01');
    expect(formatFieldValue(formula('currency'), '2.5', ja)).toBe('¥3');
  });

  it('formulaResultValue: numbers as decimal strings, blanks as null, errors as #Error!', () => {
    expect(formulaResultValue(formula('currency'), { ok: true, value: 1500 }, ja)).toEqual({
      value: '1500',
      display: '¥1,500',
    });
    expect(formulaResultValue(formula('number'), { ok: true, value: 1e21 }, ja).value).toBe(
      '1000000000000000000000',
    );
    expect(formulaResultValue(formula('text'), { ok: true, value: null }, ja)).toEqual({
      value: null,
      display: null,
    });
    const message = { ja: '0 で除算しています。', en: 'Division by zero.' };
    expect(
      formulaResultValue(
        formula('number'),
        {
          ok: false,
          error: { code: 'FORMULA_DIVIDE_BY_ZERO', position: 0, length: 1, params: {}, message },
        },
        ja,
      ),
    ).toEqual({
      value: null,
      display: '#Error!',
      error: { code: 'FORMULA_DIVIDE_BY_ZERO', message },
    });
  });
});
