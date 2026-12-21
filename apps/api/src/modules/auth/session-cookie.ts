import { createHash, randomBytes } from 'node:crypto';

/**
 * Production uses the `__Host-` prefix: browsers then only accept the cookie
 * when it is Secure, has Path=/ and no Domain, so a subdomain can never set
 * or overwrite it.
 */
export const PROD_COOKIE_NAME = '__Host-novacrm_sid';
export const DEV_COOKIE_NAME = 'novacrm_sid';

export interface CookieSettings {
  name: string;
  secure: boolean;
}

export function cookieSettings(nodeEnv: 'development' | 'test' | 'production'): CookieSettings {
  return nodeEnv === 'production'
    ? { name: PROD_COOKIE_NAME, secure: true }
    : { name: DEV_COOKIE_NAME, secure: false };
}

/** Parses a Cookie header. The first value wins when a name repeats. */
export function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    let value = part.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1);
    }
    if (name && !cookies.has(name)) cookies.set(name, value);
  }
  return cookies;
}

/**
 * Builds the Set-Cookie value for a session. Without `maxAgeSeconds` it is a
 * browser-session cookie (dropped when the browser closes).
 */
export function serializeSessionCookie(
  settings: CookieSettings,
  token: string,
  maxAgeSeconds?: number,
): string {
  const parts = [`${settings.name}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (settings.secure) parts.push('Secure');
  if (maxAgeSeconds !== undefined) parts.push(`Max-Age=${Math.floor(maxAgeSeconds)}`);
  return parts.join('; ');
}

/** Set-Cookie value that deletes the session cookie. */
export function serializeClearedCookie(settings: CookieSettings): string {
  const parts = [
    `${settings.name}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (settings.secure) parts.push('Secure');
  return parts.join('; ');
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** A new random session token: 32 bytes (256 bits), base64url (43 chars). */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function isWellFormedToken(token: string | undefined): token is string {
  return token !== undefined && TOKEN_PATTERN.test(token);
}

/** Only this SHA-256 hash is stored in `sessions.token_hash`. */
export function hashSessionToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
