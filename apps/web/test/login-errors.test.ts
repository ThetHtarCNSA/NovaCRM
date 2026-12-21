import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import ja from '../messages/ja.json';
import { loginErrorKey } from '../lib/login-errors';

describe('loginErrorKey', () => {
  it('maps API error codes to message keys', () => {
    expect(loginErrorKey({ code: 'AUTH_INVALID_CREDENTIALS' })).toBe('invalidCredentials');
    expect(loginErrorKey({ code: 'AUTH_ACCOUNT_LOCKED' })).toBe('accountLocked');
    expect(loginErrorKey({ code: 'AUTH_ACCOUNT_LOCKED_BY_ADMIN' })).toBe('accountLockedByAdmin');
    expect(loginErrorKey({ code: 'VALIDATION_FAILED' })).toBe('invalidInput');
  });

  it('falls back to "unknown" for anything else', () => {
    expect(loginErrorKey({ code: 'SOMETHING_NEW' })).toBe('unknown');
    expect(loginErrorKey({ code: 'toString' })).toBe('unknown');
    expect(loginErrorKey({ code: 42 })).toBe('unknown');
    expect(loginErrorKey(null)).toBe('unknown');
    expect(loginErrorKey('oops')).toBe('unknown');
  });

  it('has a translation for every key', () => {
    const keys = [
      'invalidCredentials',
      'accountLocked',
      'accountLockedByAdmin',
      'invalidInput',
      'network',
      'unknown',
    ] as const;
    for (const key of keys) {
      expect(ja.LoginErrors[key]).toBeTruthy();
      expect(en.LoginErrors[key]).toBeTruthy();
    }
  });
});

describe('apiUrl', () => {
  it('reads API_URL and defaults to localhost:4000', async () => {
    const { apiUrl } = await import('../lib/api-url');
    expect(apiUrl({})).toBe('http://localhost:4000');
    expect(apiUrl({ API_URL: ' ' })).toBe('http://localhost:4000');
    expect(apiUrl({ API_URL: 'https://api.example.com/' })).toBe('https://api.example.com');
  });
});
