import { describe, expect, it } from 'vitest';
import { parseApiError } from '../lib/api-error';
import { defaultPermissionProfile, localizedLabel, localizedPlural } from '../lib/labels';

describe('parseApiError', () => {
  const body = {
    code: 'VALIDATION_FAILED',
    message: { ja: '入力内容に誤りがあります。', en: 'Some fields are invalid.' },
    details: {
      fields: [
        { path: 'email', code: 'FIELD_INVALID_EMAIL', message: { ja: 'メール形式', en: 'Email' } },
        { path: 'email', code: 'FIELD_REQUIRED', message: { ja: 'second', en: 'second' } },
        {
          path: 'lastName',
          code: 'FIELD_REQUIRED',
          message: { ja: '必須項目です。', en: 'This field is required.' },
        },
      ],
    },
  };

  it('reads code, the message for the locale and the first message per field', () => {
    expect(parseApiError(400, body, 'ja')).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      message: '入力内容に誤りがあります。',
      fieldErrors: { email: 'メール形式', lastName: '必須項目です。' },
    });
    expect(parseApiError(400, body, 'en')).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      message: 'Some fields are invalid.',
      fieldErrors: { email: 'Email', lastName: 'This field is required.' },
    });
  });

  it('defaults to Japanese', () => {
    expect(parseApiError(400, body).message).toBe('入力内容に誤りがあります。');
  });

  it.each([
    null,
    'text',
    42,
    { details: 'x' },
    { details: { fields: [null, { path: 1 }, { path: 'a', message: 'plain' }] } },
    { message: 'not localized' },
  ])('tolerates an unexpected body: %j', (bad) => {
    expect(parseApiError(500, bad)).toMatchObject({
      status: 500,
      code: 'UNKNOWN',
      message: null,
      fieldErrors: {},
    });
  });

  it('keeps the details object (e.g. referencedBy) and ignores a non-object one', () => {
    const referencedBy = [{ objectApiName: 'A__c', fieldApiName: 'B__c' }];
    expect(
      parseApiError(409, { code: 'OBJECT_IN_USE', details: { referencedBy } }).details,
    ).toEqual({ referencedBy });
    expect(parseApiError(500, { details: 'x' }).details).toEqual({});
  });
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
