import { describe, expect, it } from 'vitest';
import {
  cookieSettings,
  DEV_COOKIE_NAME,
  generateSessionToken,
  hashSessionToken,
  isWellFormedToken,
  parseCookies,
  PROD_COOKIE_NAME,
  serializeClearedCookie,
  serializeSessionCookie,
} from './session-cookie';

describe('cookieSettings', () => {
  it('uses the __Host- prefix and Secure in production only', () => {
    expect(cookieSettings('production')).toEqual({ name: '__Host-novacrm_sid', secure: true });
    expect(cookieSettings('development')).toEqual({ name: 'novacrm_sid', secure: false });
    expect(cookieSettings('test')).toEqual({ name: 'novacrm_sid', secure: false });
  });
});

describe('parseCookies', () => {
  it('parses names and values, keeping the first of duplicates', () => {
    const c = parseCookies('a=1; novacrm_sid=abc ; a=2; quoted="x y"; broken; =v');
    expect(c.get('a')).toBe('1');
    expect(c.get('novacrm_sid')).toBe('abc');
    expect(c.get('quoted')).toBe('x y');
    expect(c.size).toBe(3);
  });

  it('returns an empty map without a header', () => {
    expect(parseCookies(undefined).size).toBe(0);
  });
});

describe('serializeSessionCookie', () => {
  const token = 'T'.repeat(43);

  it('builds a browser-session cookie without Max-Age', () => {
    expect(serializeSessionCookie(cookieSettings('development'), token)).toBe(
      `${DEV_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax`,
    );
  });

  it('adds Max-Age for remember-me and Secure in production (no Domain)', () => {
    const header = serializeSessionCookie(cookieSettings('production'), token, 30 * 86_400);
    expect(header).toBe(
      `${PROD_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=2592000`,
    );
    expect(header).not.toMatch(/Domain/i);
  });

  it('clears the cookie with Max-Age=0', () => {
    expect(serializeClearedCookie(cookieSettings('production'))).toMatch(
      /^__Host-novacrm_sid=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0; .*; Secure$/,
    );
  });
});

describe('session tokens', () => {
  it('are random, 43 base64url chars and hash to 32 bytes', () => {
    const a = generateSessionToken();
    const b = generateSessionToken();
    expect(a).not.toBe(b);
    expect(isWellFormedToken(a)).toBe(true);
    expect(hashSessionToken(a)).toHaveLength(32);
    expect(hashSessionToken(a).equals(hashSessionToken(a))).toBe(true);
  });

  it('rejects malformed tokens', () => {
    expect(isWellFormedToken(undefined)).toBe(false);
    expect(isWellFormedToken('short')).toBe(false);
    expect(isWellFormedToken(`${'a'.repeat(42)}!`)).toBe(false);
  });
});
