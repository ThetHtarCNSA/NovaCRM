import { describe, expect, it } from 'vitest';
import { FIELD_TYPE_KEYS, isFieldTypeKey } from './field-types';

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
