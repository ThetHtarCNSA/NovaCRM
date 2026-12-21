import { describe, expect, it } from 'vitest';
import { localeFromAcceptLanguage, translate } from './messages';

describe('translate', () => {
  it('returns the message in ja and en with params filled in', () => {
    expect(translate('ja', 'AUTH_ACCOUNT_LOCKED', { minutes: 15 })).toBe(
      'アカウントがロックされています。15分後に再試行するか、管理者に連絡してください。',
    );
    expect(translate('en', 'AUTH_ACCOUNT_LOCKED', { minutes: 15 })).toBe(
      'Your account is locked. Try again in 15 minutes or contact your administrator.',
    );
  });

  it('admin lock message does not mention a waiting time', () => {
    expect(translate('ja', 'AUTH_ACCOUNT_LOCKED_BY_ADMIN')).toBe(
      'アカウントがロックされています。管理者に連絡してください。',
    );
    expect(translate('ja', 'AUTH_ACCOUNT_LOCKED_BY_ADMIN')).not.toContain('分後');
  });

  it('leaves unknown placeholders untouched', () => {
    expect(translate('en', 'FIELD_TOO_LONG')).toBe('Must be {max} characters or fewer.');
  });
});

describe('localeFromAcceptLanguage', () => {
  it.each([
    [undefined, 'ja'],
    ['', 'ja'],
    ['en', 'en'],
    ['en-US,en;q=0.9', 'en'],
    ['ja-JP', 'ja'],
    ['fr-FR, en;q=0.5, ja;q=0.8', 'ja'],
    ['fr, de', 'ja'],
    ['en;q=0, ja;q=0.1', 'ja'],
    ['my-MM, en;q=0.7', 'en'],
  ])('%j -> %s', (header, expected) => {
    expect(localeFromAcceptLanguage(header)).toBe(expected);
  });
});
