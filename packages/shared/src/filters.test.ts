import { describe, expect, it } from 'vitest';
import { FIELD_TYPE_KEYS, type FieldTypeKey } from './field-types';
import {
  checkFilterCondition,
  FILTER_OPERATORS,
  type FilterOperator,
  filterOperatorsOf,
  resolveDateRange,
} from './filters';

const value = (apiName: string, isActive = true) => ({
  apiName,
  labelJa: apiName,
  labelEn: apiName,
  isActive,
  isDefault: false,
});
const check = (type: FieldTypeKey, operator: FilterOperator, ...values: string[]) => {
  const result = checkFilterCondition(
    { apiName: 'F__c', type, picklistValues: [value('Won'), value('Old', false)] },
    { operator, values },
  );
  return result.ok ? result.values : result.code;
};

describe('filterOperatorsOf', () => {
  it('covers every field type; formula and external lookup have none', () => {
    const none = FIELD_TYPE_KEYS.filter((t) => filterOperatorsOf(t).length === 0);
    expect([...none].sort()).toEqual(['external_lookup', 'formula']);
    expect(filterOperatorsOf('encrypted_text')).toEqual(['blank', 'not_blank']);
    expect(filterOperatorsOf('text')).toContain('starts_with');
    expect(filterOperatorsOf('text')).not.toContain('lt');
    expect(filterOperatorsOf('currency')).not.toContain('contains');
  });
});

describe('checkFilterCondition', () => {
  it('normalizes values by type', () => {
    expect(check('currency', 'gte', ' 0012.50 ')).toEqual(['12.5']);
    expect(check('time', 'lt', '9:30')).toBe('FIELD_INVALID_TIME');
    expect(check('time', 'lt', '09:30')).toEqual(['09:30:00.000']);
    expect(check('date', 'eq', '2026-12-28')).toEqual(['2026-12-28']);
    expect(check('datetime', 'eq', '2026-12-28')).toEqual(['2026-12-28']);
    expect(check('checkbox', 'eq', 'true')).toEqual(['true']);
    expect(check('lookup', 'contains', ' 株式会社 ')).toEqual(['株式会社']);
  });

  it('takes several picklist values (any case, inactive too), each once', () => {
    expect(check('picklist', 'eq', 'won', 'Old', 'WON')).toEqual(['Won', 'Old']);
    expect(check('multi_picklist', 'contains', 'Won', 'Old')).toEqual(['Won', 'Old']);
    expect(check('picklist', 'eq', 'Unknown')).toBe('FIELD_INVALID_PICKLIST');
  });

  it('refuses wrong values and operators', () => {
    expect(check('number', 'eq', 'abc')).toBe('FIELD_INVALID_NUMBER');
    expect(check('date', 'eq', '2026-02-30')).toBe('FIELD_INVALID_DATE');
    expect(check('checkbox', 'eq', 'yes')).toBe('FIELD_INVALID');
    expect(check('text', 'eq', '  ')).toBe('FIELD_REQUIRED');
    expect(check('text', 'eq')).toBe('FIELD_REQUIRED');
    expect(check('text', 'eq', 'a', 'b')).toBe('FIELD_INVALID');
    expect(check('text', 'gt', 'a')).toBe('FIELD_NOT_FILTERABLE');
    for (const operator of FILTER_OPERATORS) {
      expect(check('formula', operator, '1')).toBe('FIELD_NOT_FILTERABLE');
    }
  });

  it('blank operators ignore values', () => {
    expect(check('geolocation', 'blank', 'x')).toEqual([]);
    expect(check('text', 'not_blank')).toEqual([]);
  });
});

describe('resolveDateRange', () => {
  it('a day is a range of one day', () => {
    expect(resolveDateRange('2026-12-28')).toEqual({ from: '2026-12-28', to: '2026-12-28' });
    expect(resolveDateRange('THIS_MONTH')).toBeNull();
  });
});
