import { describe, expect, it } from 'vitest';
import { joinFieldSettings, parseFieldConfig, splitFieldSettings } from './field-types';
import {
  changeFieldPermission,
  createFieldSchema,
  defaultFieldPermissionFor,
  fieldOptionIssues,
  isValidDefaultValue,
  lookupOnDeleteIssues,
  normalizeFieldApiName,
  picklistValuesSchema,
  updateFieldSchema,
  updateLayoutSchema,
} from './fields';

const RELATED_ID = '0193f0a4-6c1e-7a3b-9d2e-1f2a3b4c5d6e';
const base = { apiName: 'Amount', labelJa: '金額', labelEn: 'Amount' };

function issues(result: { success: boolean; error?: { issues: unknown[] } }) {
  return (result.error?.issues ?? []) as { path: PropertyKey[]; params?: { code?: string } }[];
}

describe('normalizeFieldApiName', () => {
  it.each([
    ['Amount', 'Amount__c'],
    [' Amount__C ', 'Amount__c'],
    ['Due_Date', 'Due_Date__c'],
  ])('%j -> %j', (input, expected) => {
    expect(normalizeFieldApiName(input)).toBe(expected);
  });

  it.each(['', '1abc', 'a__b', 'a_', '_a', 'a-b', 'x'.repeat(41)])('refuses %j', (input) => {
    expect(normalizeFieldApiName(input)).toBeNull();
  });
});

describe('createFieldSchema', () => {
  it('fills defaults and validates settings with the registry', () => {
    const out = createFieldSchema.parse({ ...base, type: 'currency' });
    expect(out).toMatchObject({
      apiName: 'Amount__c',
      required: false,
      defaultValue: null,
      description: null,
      helpText: null,
      trackHistory: false,
      addToLayout: true,
      settings: { length: 16, decimal_places: 0 },
    });
  });

  it('reports registry errors under settings.*', () => {
    const result = createFieldSchema.safeParse({
      ...base,
      type: 'number',
      settings: { length: 18, decimal_places: 2 },
    });
    expect(result.success).toBe(false);
    expect(issues(result).map((i) => i.path.join('.'))).toEqual(['settings.decimal_places']);
  });

  it('auto number: display format needs {0…} (own error code)', () => {
    const result = createFieldSchema.safeParse({
      ...base,
      type: 'auto_number',
      settings: { display_format: 'INV-' },
    });
    expect(issues(result)[0]).toMatchObject({
      path: ['settings', 'display_format'],
      params: { code: 'FIELD_INVALID_AUTO_NUMBER_FORMAT' },
    });
    expect(
      createFieldSchema.safeParse({
        ...base,
        type: 'auto_number',
        settings: { display_format: 'INV-{0000}', starting_number: -1 },
      }).success,
    ).toBe(false);
    expect(
      createFieldSchema.safeParse({
        ...base,
        type: 'auto_number',
        settings: { display_format: 'INV-{0000}', starting_number: 0 },
      }).success,
    ).toBe(true);
  });

  it('master-detail is always required; sending required: false is refused', () => {
    const settings = { related_object_id: RELATED_ID };
    expect(createFieldSchema.parse({ ...base, type: 'master_detail', settings }).required).toBe(
      true,
    );
    const result = createFieldSchema.safeParse({
      ...base,
      type: 'master_detail',
      settings,
      required: false,
    });
    expect(issues(result)[0]).toMatchObject({
      path: ['required'],
      params: { code: 'FIELD_OPTION_NOT_ALLOWED' },
    });
  });

  it('lookup: related object required, on_delete clear | restrict', () => {
    expect(createFieldSchema.safeParse({ ...base, type: 'lookup' }).success).toBe(false);
    expect(
      createFieldSchema.safeParse({
        ...base,
        type: 'lookup',
        settings: { related_object_id: RELATED_ID, on_delete: 'cascade' },
      }).success,
    ).toBe(false);
    expect(
      createFieldSchema.parse({
        ...base,
        type: 'lookup',
        settings: { related_object_id: RELATED_ID },
      }).settings,
    ).toMatchObject({ on_delete: 'clear' });
  });

  it('formula: return type required', () => {
    const result = createFieldSchema.safeParse({
      ...base,
      type: 'formula',
      settings: { formula: '1 + 1' },
    });
    expect(issues(result).map((i) => i.path.join('.'))).toContain('settings.return_type');
  });

  it('roll-up: COUNT/SUM/MIN/MAX only; SUM needs field_to_aggregate', () => {
    const s = { summarized_object_id: RELATED_ID };
    expect(
      createFieldSchema.safeParse({
        ...base,
        type: 'roll_up_summary',
        settings: { ...s, function: 'AVG' },
      }).success,
    ).toBe(false);
    expect(
      createFieldSchema.safeParse({
        ...base,
        type: 'roll_up_summary',
        settings: { ...s, function: 'SUM' },
      }).success,
    ).toBe(false);
    expect(
      createFieldSchema.safeParse({
        ...base,
        type: 'roll_up_summary',
        settings: { ...s, function: 'COUNT' },
      }).success,
    ).toBe(true);
  });

  it('computed types cannot be required or have a default value', () => {
    const result = createFieldSchema.safeParse({
      ...base,
      type: 'formula',
      settings: { return_type: 'number', formula: '1' },
      required: true,
      defaultValue: '1',
    });
    expect(issues(result).map((i) => i.path.join('.'))).toEqual(['required', 'defaultValue']);
  });

  it('picklist: values required; other types refuse them', () => {
    expect(issues(createFieldSchema.safeParse({ ...base, type: 'picklist' }))[0]).toMatchObject({
      path: ['picklistValues'],
      params: { code: 'FIELD_REQUIRED' },
    });
    expect(
      createFieldSchema.safeParse({ ...base, type: 'picklist', picklistValues: [] }).success,
    ).toBe(false);
    expect(
      issues(createFieldSchema.safeParse({ ...base, type: 'text', picklistValues: ['A'] }))[0],
    ).toMatchObject({ path: ['picklistValues'], params: { code: 'FIELD_OPTION_NOT_ALLOWED' } });
    const ok = createFieldSchema.parse({
      ...base,
      type: 'multi_picklist',
      picklistValues: [' Hot ', { apiName: 'Cold', labelJa: '低', labelEn: 'Cold' }],
      settings: { sort_alphabetically: true, first_value_default: true },
    });
    expect(ok.picklistValues).toEqual([
      { apiName: 'Hot' },
      { apiName: 'Cold', labelJa: '低', labelEn: 'Cold' },
    ]);
    expect(ok.settings).toMatchObject({ visible_lines: 4, restricted: true });
  });

  it('checks the default value against the type', () => {
    const ok = (type: string, defaultValue: string, settings = {}) =>
      createFieldSchema.safeParse({ ...base, type, defaultValue, settings }).success;
    expect(ok('number', '123')).toBe(true);
    expect(ok('number', '1.5')).toBe(false); // 0 decimal places
    expect(ok('currency', 'abc')).toBe(false);
    expect(ok('date', '2026-02-29')).toBe(false);
    expect(ok('date', '2028-02-29')).toBe(true);
    expect(ok('email', 'x@example.co.jp')).toBe(true);
    expect(ok('email', 'nope')).toBe(false);
    expect(ok('text', 'abcdef', { length: 5 })).toBe(false);
    expect(ok('checkbox', 'true')).toBe(false); // uses default_checked
    expect(ok('picklist', 'A')).toBe(false); // uses first_value_default
  });

  it('external lookup passes the schema (the API refuses it with FIELD_TYPE_DISABLED)', () => {
    expect(createFieldSchema.safeParse({ ...base, type: 'external_lookup' }).success).toBe(true);
  });

  it('fieldPermissions: profile ids unique', () => {
    const row = { profileId: RELATED_ID, visible: true, readOnly: false };
    const result = createFieldSchema.safeParse({
      ...base,
      type: 'text',
      fieldPermissions: [row, row],
    });
    expect(issues(result)[0]).toMatchObject({
      path: ['fieldPermissions', 1, 'profileId'],
      params: { code: 'FIELD_DUPLICATE' },
    });
  });

  it('refuses unknown keys and invalid types', () => {
    expect(createFieldSchema.safeParse({ ...base, type: 'text', extra: 1 }).success).toBe(false);
    expect(createFieldSchema.safeParse({ ...base, type: 'blob' }).success).toBe(false);
  });
});

describe('picklistValuesSchema', () => {
  it('values are unique after trim, ignoring case', () => {
    const result = picklistValuesSchema.safeParse(['Hot', ' hot ']);
    expect(issues(result)[0]).toMatchObject({
      path: [1, 'apiName'],
      params: { code: 'FIELD_DUPLICATE' },
    });
    expect(picklistValuesSchema.safeParse(['Hot', 'Warm']).success).toBe(true);
  });
});

describe('fieldOptionIssues', () => {
  it('on update, missing picklist values mean "unchanged"', () => {
    expect(
      fieldOptionIssues({
        type: 'picklist',
        required: undefined,
        defaultValue: null,
        settings: {},
        picklistValues: undefined,
        picklistValuesRequired: false,
      }),
    ).toEqual([]);
  });
});

describe('lookupOnDeleteIssues (required lookup → restrict only)', () => {
  const issue = [{ path: 'settings.on_delete', code: 'FIELD_LOOKUP_REQUIRED_RESTRICT' }];
  it.each([
    ['lookup', true, { on_delete: 'clear' }, issue],
    ['lookup', true, {}, issue],
    ['lookup', true, { on_delete: 'restrict' }, []],
    ['lookup', false, { on_delete: 'clear' }, []],
    ['lookup', undefined, { on_delete: 'clear' }, []],
    ['master_detail', true, {}, []],
  ] as const)('%s required=%s %j', (type, required, settings, expected) => {
    expect(lookupOnDeleteIssues({ type, required, settings })).toEqual(expected);
  });

  it('createFieldSchema refuses a required lookup that clears (the default)', () => {
    const body = {
      type: 'lookup',
      apiName: 'Account',
      labelJa: '取引先',
      labelEn: 'Account',
      required: true,
      settings: { related_object_id: RELATED_ID },
    };
    const refused = createFieldSchema.safeParse(body);
    expect(refused.success).toBe(false);
    expect(refused.error?.issues.map((i) => i.path.join('.'))).toEqual(['settings.on_delete']);
    const ok = createFieldSchema.safeParse({
      ...body,
      settings: { ...body.settings, on_delete: 'restrict' },
    });
    expect(ok.success).toBe(true);
  });
});

describe('isValidDefaultValue', () => {
  it.each([
    ['percent', '12.25', { length: 3, decimal_places: 2 }, true],
    ['percent', '1234', { length: 3, decimal_places: 2 }, false],
    ['time', '09:30', {}, true],
    ['time', '24:00', {}, false],
    ['datetime', '2026-12-22T09:00:00Z', {}, true],
    ['datetime', '2026-12-22 09:00', {}, false],
    ['url', 'https://example.com/x', {}, true],
    ['url', 'javascript:alert(1)', {}, false],
    ['text_area', 'x'.repeat(256), {}, false],
  ] as const)('%s %j -> %s', (type, value, settings, expected) => {
    expect(isValidDefaultValue(type, value, settings)).toBe(expected);
  });
});

describe('updateFieldSchema / updateLayoutSchema', () => {
  it('accepts a partial change; type/apiName pass through to be reported by the API', () => {
    expect(updateFieldSchema.parse({ labelJa: ' 新 ', type: 'number' })).toEqual({
      labelJa: '新',
      type: 'number',
    });
    expect(updateFieldSchema.safeParse({ foo: 1 }).success).toBe(false);
  });

  it('layout body lists field API names', () => {
    expect(updateLayoutSchema.parse({ fields: ['Name', 'Amount__c'] })).toEqual({
      fields: ['Name', 'Amount__c'],
    });
    expect(updateLayoutSchema.safeParse({ fields: [''] }).success).toBe(false);
  });
});

describe('joinFieldSettings', () => {
  it('is the reverse of splitFieldSettings', () => {
    for (const [type, input] of [
      ['text', { length: 80, unique: true, case_sensitive: true }],
      ['number', { length: 10, decimal_places: 2, external_id: true }],
      ['multi_picklist', { visible_lines: 6, sort_alphabetically: true }],
      ['formula', { return_type: 'number', formula: '1', decimal_places: 2 }],
      ['formula', { return_type: 'text', formula: '"a"' }],
      ['lookup', { related_object_id: RELATED_ID, on_delete: 'restrict' }],
    ] as const) {
      const settings = parseFieldConfig(type, input) as Record<string, unknown>;
      const { columns, config } = splitFieldSettings(settings);
      expect(joinFieldSettings(type, columns, config)).toEqual(settings);
    }
  });
});

describe('defaultFieldPermissionFor', () => {
  const admin = { apiName: 'system_administrator', isAdmin: true };
  const standard = { apiName: 'standard_user', isAdmin: false };
  const readOnly = { apiName: 'read_only', isAdmin: false };
  const custom = { apiName: 'sales', isAdmin: false };

  it('admins and Standard User edit, Read Only reads, other profiles are hidden', () => {
    expect(defaultFieldPermissionFor(admin, 'text')).toEqual({ visible: true, readOnly: false });
    expect(defaultFieldPermissionFor(standard, 'text')).toEqual({ visible: true, readOnly: false });
    expect(defaultFieldPermissionFor(readOnly, 'text')).toEqual({ visible: true, readOnly: true });
    expect(defaultFieldPermissionFor(custom, 'text')).toEqual({ visible: false, readOnly: false });
  });

  it.each(['formula', 'roll_up_summary', 'auto_number'] as const)('%s is read-only', (type) => {
    expect(defaultFieldPermissionFor(admin, type)).toEqual({ visible: true, readOnly: true });
    expect(defaultFieldPermissionFor(standard, type)).toEqual({ visible: true, readOnly: true });
  });
});

describe('changeFieldPermission', () => {
  const editable = { visible: true, readOnly: false };

  it('Read-Only implies Visible', () => {
    expect(
      changeFieldPermission({ visible: false, readOnly: false }, { readOnly: true }, 'text'),
    ).toEqual({ visible: true, readOnly: true });
  });

  it('unticking Visible unticks Read-Only', () => {
    expect(
      changeFieldPermission({ visible: true, readOnly: true }, { visible: false }, 'text'),
    ).toEqual({ visible: false, readOnly: false });
  });

  it('computed types stay read-only whatever is sent', () => {
    expect(changeFieldPermission(editable, { readOnly: false }, 'formula')).toEqual({
      visible: true,
      readOnly: true,
    });
    expect(changeFieldPermission(editable, { visible: false }, 'auto_number')).toEqual({
      visible: false,
      readOnly: true,
    });
  });
});
