import { API_NAME_PATTERN, FIELD_TYPES, isCustomApiName } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  defaultFieldPermission,
  STANDARD_OBJECTS,
  standardFieldSettings,
} from './provision-tenant';
import { STANDARD_FIELDS } from './standard-fields';

const objectIds = new Map(
  STANDARD_OBJECTS.map((o, i) => [o.api_name, `0193f0a4-6c1e-7a3b-9d2e-00000000000${i}`]),
);

describe('STANDARD_FIELDS', () => {
  it('covers every standard object', () => {
    expect(Object.keys(STANDARD_FIELDS).sort()).toEqual(
      STANDARD_OBJECTS.map((o) => o.api_name).sort(),
    );
  });

  it.each(Object.entries(STANDARD_FIELDS))('%s: valid, standard, name field first', (_, specs) => {
    expect(specs[0]).toMatchObject({ api_name: 'Name', is_name_field: true, required: true });
    expect(specs.filter((s) => s.is_name_field)).toHaveLength(1);
    expect(new Set(specs.map((s) => s.api_name)).size).toBe(specs.length);
    for (const spec of specs) {
      expect(spec.api_name).toMatch(API_NAME_PATTERN);
      expect(isCustomApiName(spec.api_name)).toBe(false);
      expect(FIELD_TYPES[spec.type].disabled).toBe(false);
      // Throws if the settings break the type's limits.
      expect(() => standardFieldSettings(spec, objectIds), spec.api_name).not.toThrow();
      if (spec.type === 'picklist') {
        const values = spec.picklist ?? [];
        expect(values.length, spec.api_name).toBeGreaterThan(0);
        expect(new Set(values.map((v) => v.api_name)).size).toBe(values.length);
      } else {
        expect(spec.picklist).toBeUndefined();
      }
    }
  });

  it('lookups point at a provisioned object', () => {
    const contactAccount = STANDARD_FIELDS.Contact!.find((f) => f.api_name === 'Account')!;
    expect(standardFieldSettings(contactAccount, objectIds)).toMatchObject({
      related_object_id: objectIds.get('Account'),
      on_delete: 'clear',
    });
    expect(() => standardFieldSettings(contactAccount, new Map())).toThrow(/not provisioned/);
  });
});

describe('defaultFieldPermission', () => {
  const admin = { api_name: 'system_administrator', is_admin: true };
  const standard = { api_name: 'standard_user', is_admin: false };
  const readOnly = { api_name: 'read_only', is_admin: false };
  const custom = { api_name: 'partner', is_admin: false };

  it('admin / standard user: editable · read only: read-only · others: hidden', () => {
    expect(defaultFieldPermission(admin, { type: 'text' })).toEqual({
      visible: true,
      read_only: false,
    });
    expect(defaultFieldPermission(standard, { type: 'text' })).toEqual({
      visible: true,
      read_only: false,
    });
    expect(defaultFieldPermission(readOnly, { type: 'text' })).toEqual({
      visible: true,
      read_only: true,
    });
    expect(defaultFieldPermission(custom, { type: 'text' })).toEqual({
      visible: false,
      read_only: false,
    });
  });

  it('computed fields are read-only for everyone', () => {
    for (const type of ['formula', 'auto_number', 'roll_up_summary'] as const) {
      expect(defaultFieldPermission(admin, { type })).toEqual({ visible: true, read_only: true });
      expect(defaultFieldPermission(standard, { type })).toEqual({
        visible: true,
        read_only: true,
      });
    }
  });
});
