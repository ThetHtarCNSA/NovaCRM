import { describe, expect, it } from 'vitest';
import { changeFieldPermission, defaultFieldPermissionFor } from './fields';
import { relationshipNameOf } from './formula/types';
import { canTrackHistory } from './history';
import { userRefDisplay } from './records';
import { isAuditColumn, SYSTEM_COLUMNS, SYSTEM_FIELDS } from './system-fields';

describe('system fields', () => {
  it('cover every system column once', () => {
    expect(SYSTEM_FIELDS.map((f) => f.column).toSorted()).toEqual([...SYSTEM_COLUMNS].toSorted());
  });

  it('only the owner is not an audit field', () => {
    expect(SYSTEM_COLUMNS.filter((c) => !isAuditColumn(c))).toEqual(['owner_id']);
    expect(isAuditColumn(null)).toBe(false);
  });

  it('audit fields are read-only for everyone and have no history; the owner is a normal field', () => {
    const admin = { apiName: 'system_administrator', isAdmin: true };
    expect(defaultFieldPermissionFor(admin, 'datetime', 'created_at').readOnly).toBe(true);
    expect(defaultFieldPermissionFor(admin, 'lookup', 'owner_id').readOnly).toBe(false);
    expect(
      changeFieldPermission(
        { visible: true, readOnly: true },
        { readOnly: false },
        'lookup',
        'created_by',
      ).readOnly,
    ).toBe(true);
    expect(canTrackHistory('lookup', 'owner_id')).toBe(true);
    expect(canTrackHistory('datetime', 'updated_at')).toBe(false);
  });
});

describe('relationshipNameOf', () => {
  it.each([
    ['OwnerId', 'Owner'],
    ['CreatedById', 'CreatedBy'],
    ['LastModifiedById', 'LastModifiedBy'],
    ['Account', 'Account'],
    ['Owner__c', 'Owner__r'],
    ['GridId__c', 'GridId__r'],
  ])('%s → %s', (apiName, expected) => {
    expect(relationshipNameOf({ apiName, type: 'lookup' })).toBe(expected);
  });
});

describe('userRefDisplay', () => {
  it('marks deactivated users in the language of the reader', () => {
    const user = { id: 'u', name: '山田 太郎', isActive: false };
    expect(userRefDisplay(user, 'ja')).toBe('山田 太郎 (無効)');
    expect(userRefDisplay({ ...user, name: 'Taro Yamada' }, 'en')).toBe('Taro Yamada (Inactive)');
    expect(userRefDisplay({ ...user, isActive: true }, 'ja')).toBe('山田 太郎');
  });
});
