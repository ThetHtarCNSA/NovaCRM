import { describe, expect, it } from 'vitest';
import { parseApiError } from '../lib/api-error';
import { defaultPermissionProfile, localizedLabel, localizedPlural } from '../lib/labels';

describe('parseApiError', () => {
  it('reads code, message and the first message per field', () => {
    expect(
      parseApiError(400, {
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: '入力内容に誤りがあります。',
        errors: [
          { path: 'email', code: 'FIELD_INVALID_EMAIL', message: 'メール形式' },
          { path: 'email', code: 'FIELD_REQUIRED', message: 'second' },
          { path: 'lastName', code: 'FIELD_REQUIRED', message: '必須項目です。' },
        ],
      }),
    ).toEqual({
      status: 400,
      code: 'VALIDATION_FAILED',
      message: '入力内容に誤りがあります。',
      fieldErrors: { email: 'メール形式', lastName: '必須項目です。' },
    });
  });

  it.each([null, 'text', 42, { errors: 'x' }, { errors: [null, { path: 1 }] }])(
    'tolerates an unexpected body: %j',
    (body) => {
      expect(parseApiError(500, body)).toEqual({
        status: 500,
        code: 'UNKNOWN',
        message: null,
        fieldErrors: {},
      });
    },
  );
});

describe('labels', () => {
  const item = { labelJa: '取引先', labelEn: 'Account', pluralJa: '取引先', pluralEn: 'Accounts' };

  it('picks the label for the locale (Japanese by default)', () => {
    expect(localizedLabel(item, 'ja')).toBe('取引先');
    expect(localizedLabel(item, 'en')).toBe('Account');
    expect(localizedLabel(item, 'xx')).toBe('取引先');
    expect(localizedPlural(item, 'en')).toBe('Accounts');
  });
});

describe('defaultPermissionProfile', () => {
  const admin = { apiName: 'system_administrator', isAdmin: true };
  const standard = { apiName: 'standard_user', isAdmin: false };
  const custom = { apiName: 'sales', isAdmin: false };

  it('prefers Standard User, then the first editable profile, then the first', () => {
    expect(defaultPermissionProfile([admin, custom, standard])).toBe(standard);
    expect(defaultPermissionProfile([admin, custom])).toBe(custom);
    expect(defaultPermissionProfile([admin])).toBe(admin);
    expect(defaultPermissionProfile([])).toBeUndefined();
  });
});
