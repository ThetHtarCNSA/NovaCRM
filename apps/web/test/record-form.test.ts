import type { RecordDescribeField, RecordObjectDescribe } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  buildRecordData,
  editRecordStart,
  type FormValues,
  formFields,
  isEditable,
  isMasterLocked,
  newRecordStart,
  normalizeNumberInput,
  picklistOptions,
  splitServerErrors,
  toApiValue,
  toFormValue,
  tokyoInputToIso,
  utcToTokyoInput,
  validateForm,
  withParent,
} from '../lib/record-form';

let order = 0;
function field(
  apiName: string,
  type: RecordDescribeField['type'],
  extra: Partial<RecordDescribeField> = {},
): RecordDescribeField {
  return {
    apiName,
    type,
    length: null,
    decimalPlaces: null,
    config: {},
    picklistValues: [],
    labelJa: apiName,
    labelEn: apiName,
    helpText: null,
    required: false,
    readOnly: false,
    isNameField: false,
    isCustom: apiName.endsWith('__c'),
    defaultValue: null,
    visibleLines: null,
    layoutOrder: order++,
    sortable: true,
    relatedObject: null,
    ...extra,
  };
}

const pick = (apiName: string, isActive = true, isDefault = false) => ({
  apiName,
  labelJa: `${apiName}（日本語）`,
  labelEn: `${apiName} (en)`,
  isActive,
  isDefault,
});

const textDescribe: Pick<RecordObjectDescribe, 'recordNameType'> = { recordNameType: 'text' };

describe('formFields', () => {
  it('keeps layout fields in layout order, without formula, roll-up or external lookup', () => {
    const fields = [
      field('B', 'text', { layoutOrder: 2 }),
      field('A', 'text', { layoutOrder: 1 }),
      field('Off', 'text', { layoutOrder: null }),
      field('F', 'formula', { layoutOrder: 3 }),
      field('R', 'roll_up_summary', { layoutOrder: 4 }),
      field('X', 'external_lookup', { layoutOrder: 5 }),
      field('N', 'auto_number', { layoutOrder: 0 }),
    ];
    expect(formFields({ fields }).map((f) => f.apiName)).toEqual(['N', 'A', 'B']);
  });

  it('shows the owner (never editable, never sent), not the audit fields', () => {
    const fields = formFields({
      fields: [
        field('Name', 'text', { isNameField: true }),
        field('OwnerId', 'lookup', { systemColumn: 'owner_id' }),
        field('CreatedById', 'lookup', { systemColumn: 'created_by' }),
        field('LastModifiedDate', 'datetime', { systemColumn: 'updated_at' }),
      ],
    });
    expect(fields.map((f) => f.apiName)).toEqual(['Name', 'OwnerId']);
    const start = newRecordStart(fields, null, { id: 'u1', name: '山田 太郎' });
    expect(start.values.OwnerId).toEqual({ id: 'u1', name: '山田 太郎' });
    expect(isEditable(fields[1]!, textDescribe)).toBe(false);
    const values = { ...start.values, Name: 'x' };
    expect(
      buildRecordData({ describe: textDescribe, fields, mode: 'create', start, values }),
    ).toEqual({ Name: 'x' });
  });
});

describe('normalizeNumberInput', () => {
  it('turns full-width digits and commas into plain decimals', () => {
    expect(normalizeNumberInput('１２，０００')).toBe('12000');
    expect(normalizeNumberInput('12,000')).toBe('12000');
    expect(normalizeNumberInput(' 1 234.50 ')).toBe('1234.50');
    expect(normalizeNumberInput('－３．５')).toBe('-3.5');
    expect(normalizeNumberInput('＋７')).toBe('+7');
    expect(normalizeNumberInput('abc')).toBe('abc');
    expect(normalizeNumberInput('')).toBe('');
  });

  it('is applied to number, currency and percent values', () => {
    expect(toApiValue(field('N', 'number'), '１２，０００')).toBe('12000');
    expect(toApiValue(field('C', 'currency'), '¥')).toBe('¥');
    expect(toApiValue(field('P', 'percent'), '  ')).toBeNull();
  });
});

describe('dates and times', () => {
  it('converts datetime between UTC and Asia/Tokyo', () => {
    expect(utcToTokyoInput('2026-12-23T00:00:00.000Z')).toBe('2026-12-23T09:00');
    // 15:30 UTC on 31 Dec is already 1 Jan in Tokyo.
    expect(utcToTokyoInput('2026-12-31T15:30:00.000Z')).toBe('2027-01-01T00:30');
    expect(tokyoInputToIso('2027-01-01T00:30')).toBe('2027-01-01T00:30:00+09:00');
    expect(new Date(tokyoInputToIso('2027-01-01T00:30')).toISOString()).toBe(
      '2026-12-31T15:30:00.000Z',
    );
    expect(utcToTokyoInput('nope')).toBe('');
  });

  it('round-trips datetime through the form', () => {
    const f = field('At', 'datetime');
    const shown = toFormValue(f, '2026-12-23T20:00:00.000Z');
    expect(shown).toBe('2026-12-24T05:00');
    expect(toApiValue(f, shown)).toBe('2026-12-24T05:00:00+09:00');
  });

  it('日付が1日ずれないこと: a date is never shifted by the time zone', () => {
    const f = field('Day', 'date');
    for (const day of ['2026-01-01', '2026-12-31', '2024-02-29']) {
      expect(toFormValue(f, day)).toBe(day);
      expect(toApiValue(f, day)).toBe(day);
    }
  });

  it('a time is never shifted by the time zone', () => {
    const f = field('Clock', 'time');
    expect(toFormValue(f, '23:30:00.000')).toBe('23:30');
    expect(toFormValue(f, '00:15:30.000')).toBe('00:15:30');
    expect(toApiValue(f, '23:30')).toBe('23:30');
  });
});

describe('newRecordStart', () => {
  it('prefills defaults: text, checkbox, first-value picklist, multi-select, datetime', () => {
    const fields = [
      field('Txt', 'text', { defaultValue: 'hello' }),
      field('Flag', 'checkbox', { config: { default_checked: true } }),
      field('Off', 'checkbox'),
      field('Pick', 'picklist', {
        picklistValues: [pick('A', true, true), pick('B')],
      }),
      field('Multi', 'multi_picklist', {
        picklistValues: [pick('X', true, true), pick('Y'), pick('Z', true, true)],
      }),
      field('At', 'datetime', { defaultValue: '2026-12-23T00:00:00Z' }),
      field('Day', 'date', { defaultValue: '2026-12-31' }),
      field('Geo', 'geolocation'),
      field('Acc', 'lookup'),
      field('Seq', 'auto_number'),
    ];
    expect(newRecordStart(fields).values).toEqual({
      Txt: 'hello',
      Flag: true,
      Off: false,
      Pick: 'A',
      Multi: ['X', 'Z'],
      At: '2026-12-23T09:00',
      Day: '2026-12-31',
      Geo: { latitude: '', longitude: '' },
      Acc: null,
      Seq: '',
    });
  });

  it('an inactive default value is not prefilled', () => {
    const f = field('Pick', 'picklist', { picklistValues: [pick('A', false, true), pick('B')] });
    expect(newRecordStart([f]).values.Pick).toBe('');
  });
});

describe('picklistOptions', () => {
  const f = field('Pick', 'picklist', {
    picklistValues: [pick('A'), pick('Old', false), pick('B')],
  });

  it('a new record only offers active values', () => {
    expect(picklistOptions(f, 'ja', undefined).map((o) => o.apiName)).toEqual(['A', 'B']);
  });

  it('an edit keeps the inactive value the record has', () => {
    expect(picklistOptions(f, 'en', 'Old')).toEqual([
      { apiName: 'A', label: 'A (en)', inactive: false },
      { apiName: 'Old', label: 'Old (en)', inactive: true },
      { apiName: 'B', label: 'B (en)', inactive: false },
    ]);
  });

  it('multi-select keeps inactive values and values outside the list', () => {
    const multi = { ...f, type: 'multi_picklist' as const };
    expect(picklistOptions(multi, 'ja', ['Old', 'Free']).map((o) => o.apiName)).toEqual([
      'A',
      'Old',
      'B',
      'Free',
    ]);
  });

  it('an edit can save other fields while an inactive value stays', () => {
    const fields = [f, field('Memo', 'text')];
    const start = editRecordStart(fields, {
      name: 'r',
      fields: { Pick: { value: 'Old', display: 'Old' }, Memo: { value: 'a', display: 'a' } },
    });
    const values = { ...start.values, Memo: 'b' };
    const input = { describe: textDescribe, fields, mode: 'edit' as const, start, values };
    expect(validateForm(input)).toEqual({});
    expect(buildRecordData(input)).toEqual({ Memo: 'b' });
    // Choosing it again explicitly is accepted too (the API keeps the existing value).
    expect(validateForm({ ...input, values: { ...values, Pick: 'Old' } })).toEqual({});
  });
});

describe('buildRecordData', () => {
  const fields = [
    field('Name', 'text', { isNameField: true, required: true }),
    field('Memo', 'text'),
    field('Amount', 'currency', { length: 16 }),
    field('Flag', 'checkbox'),
    field('Multi', 'multi_picklist', { picklistValues: [pick('X'), pick('Y')] }),
    field('Acc', 'lookup'),
    field('Geo', 'geolocation', { decimalPlaces: 4 }),
    field('Seq', 'auto_number'),
    field('Locked', 'text', { readOnly: true }),
  ];

  it('a new record sends every editable field, null when blank', () => {
    const start = newRecordStart(fields);
    const values: FormValues = { ...start.values, Name: '株式会社テスト', Amount: '１，５００' };
    const input = { describe: textDescribe, fields, mode: 'create' as const, start, values };
    expect(validateForm(input)).toEqual({});
    expect(buildRecordData(input)).toEqual({
      Name: '株式会社テスト',
      Memo: null,
      Amount: '1500',
      Flag: false,
      Multi: null,
      Acc: null,
      Geo: null,
    });
  });

  it('an edit sends only the changed fields and null for a cleared value', () => {
    const start = editRecordStart(fields, {
      name: '旧名',
      fields: {
        Name: { value: '旧名', display: '旧名' },
        Memo: { value: 'メモ', display: 'メモ' },
        Amount: { value: '1500', display: '¥1,500' },
        Multi: { value: ['X'], display: 'X' },
        Acc: { value: '0190a1b2-0000-7000-8000-000000000001', display: '取引先A' },
        Geo: { value: { latitude: 35.6812, longitude: 139.7671 }, display: '' },
        Seq: { value: 'S-001', display: 'S-001' },
      },
    });
    expect(start.values.Acc).toEqual({
      id: '0190a1b2-0000-7000-8000-000000000001',
      name: '取引先A',
    });
    const values: FormValues = {
      ...start.values,
      Memo: '',
      Amount: '',
      Multi: [],
      Acc: null,
      Geo: { latitude: '', longitude: '' },
    };
    const input = { describe: textDescribe, fields, mode: 'edit' as const, start, values };
    expect(validateForm(input)).toEqual({});
    expect(buildRecordData(input)).toEqual({
      Memo: null,
      Amount: null,
      Multi: null,
      Acc: null,
      Geo: null,
    });
    // Nothing changed: nothing is sent.
    expect(buildRecordData({ ...input, values: start.values })).toEqual({});
  });

  it('an auto-numbered record name is never sent', () => {
    const name = field('Name', 'text', { isNameField: true, required: true, readOnly: true });
    const auto = { recordNameType: 'auto_number' as const };
    const start = newRecordStart([name]);
    const input = { describe: auto, fields: [name], mode: 'create' as const, start };
    expect(buildRecordData({ ...input, values: start.values })).toEqual({});
    expect(validateForm({ ...input, values: start.values })).toEqual({});
  });
});

describe('validateForm', () => {
  it('reports required, then the shared value rules', () => {
    const fields = [
      field('Name', 'text', { isNameField: true, required: true }),
      field('Mail', 'email'),
      field('Big', 'number', { length: 3, decimalPlaces: 0 }),
      field('Geo', 'geolocation'),
      field('Rich', 'rich_text_area', { required: true }),
    ];
    const start = newRecordStart(fields);
    const values: FormValues = {
      ...start.values,
      Name: '  ',
      Mail: 'not-an-email',
      Big: '１２，３４５',
      Geo: { latitude: '91', longitude: '0' },
      Rich: '<p></p>',
    };
    expect(validateForm({ describe: textDescribe, fields, mode: 'create', start, values })).toEqual(
      {
        Name: { code: 'FIELD_REQUIRED' },
        Mail: { code: 'FIELD_INVALID_EMAIL' },
        Big: { code: 'FIELD_TOO_MANY_DIGITS', params: { max: 3 } },
        Geo: { code: 'FIELD_INVALID_GEOLOCATION' },
        Rich: { code: 'FIELD_REQUIRED' },
      },
    );
  });

  it('skips read-only fields (FLS) even when required', () => {
    const fields = [field('Locked', 'text', { required: true, readOnly: true })];
    const start = newRecordStart(fields);
    expect(
      validateForm({ describe: textDescribe, fields, mode: 'create', start, values: start.values }),
    ).toEqual({});
  });
});

describe('isEditable', () => {
  it('a master-detail keeps its master unless reparenting is allowed', () => {
    const md = field('Parent', 'master_detail');
    const id = '0190a1b2-0000-7000-8000-000000000001';
    expect(isEditable(md, textDescribe, undefined)).toBe(true);
    expect(isEditable(md, textDescribe, null)).toBe(true);
    expect(isEditable(md, textDescribe, id)).toBe(false);
    const reparent = { ...md, config: { allow_reparenting: true } };
    expect(isEditable(reparent, textDescribe, id)).toBe(true);
  });
});

describe('isMasterLocked', () => {
  const id = '0190a1b2-0000-7000-8000-000000000001';
  it('only for a stored master that cannot be changed (not for FLS read-only or lookups)', () => {
    const md = field('Parent', 'master_detail');
    expect(isMasterLocked(md, id)).toBe(true);
    expect(isMasterLocked(md, undefined)).toBe(false);
    expect(isMasterLocked({ ...md, readOnly: true }, id)).toBe(false);
    expect(isMasterLocked({ ...md, config: { allow_reparenting: true } }, id)).toBe(false);
    expect(isMasterLocked(field('Ref', 'lookup'), id)).toBe(false);
  });
});

describe('new record from a related list', () => {
  const parent = { fieldApiName: 'Parent__c', id: 'p1', name: '親' };
  const name = field('Name', 'text', { isNameField: true });
  const link = field('Parent__c', 'master_detail');

  it('starts with the parent filled in', () => {
    const start = newRecordStart([name, link], parent);
    expect(start.values).toEqual({ Name: '', Parent__c: { id: 'p1', name: '親' } });
    expect(newRecordStart([name], parent).values).toEqual({ Name: '' });
  });

  it('sends the parent also when its field is not on the form; never overrides the form', () => {
    expect(withParent({ Name: 'a' }, [name], parent)).toEqual({ Name: 'a', Parent__c: 'p1' });
    const cleared = { Name: 'a', Parent__c: null };
    expect(withParent(cleared, [name, link], parent)).toEqual(cleared);
    expect(withParent({ Name: 'a' }, [name], null)).toEqual({ Name: 'a' });
  });
});

describe('splitServerErrors', () => {
  it('maps data.<ApiName> to fields and keeps the others apart', () => {
    expect(
      splitServerErrors({ 'data.Mail__c': '形式が正しくありません。', ownerId: '不明' }),
    ).toEqual({ byField: { Mail__c: '形式が正しくありません。' }, other: ['不明'] });
  });
});
