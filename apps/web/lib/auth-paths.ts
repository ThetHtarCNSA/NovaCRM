/**
 * Path rules for the login flow. Paths here are locale-less ("/home"), as
 * used by the next-intl navigation helpers.
 */

export const LOGIN_PATH = '/login';
export const HOME_PATH = '/home';
export const SETUP_PATH = '/setup';
export const SETUP_OBJECTS_PATH = '/setup/objects';
export const SETUP_USERS_PATH = '/setup/users';
export const SETUP_FISCAL_YEAR_PATH = '/setup/fiscal-year';
export const SETUP_NAVIGATION_PATH = '/setup/navigation';
export const SETUP_PERMISSIONS_PATH = '/setup/permissions';

/** Session cookie names set by the API (dev/test and production). */
export const SESSION_COOKIE_NAMES = ['novacrm_sid', '__Host-novacrm_sid'] as const;

const MAX_NEXT_LENGTH = 2048;

/** Pages that can be opened without a session. */
export function isPublicPath(path: string): boolean {
  return path === LOGIN_PATH || path.startsWith(`${LOGIN_PATH}/`);
}

/**
 * Returns `next` only when it is a same-site, locale-less app path; otherwise
 * the home page. Blocks open redirects such as "//evil.example" or
 * "/\\evil.example" and loops back to the login page.
 */
export function safeNextPath(next: string | string[] | null | undefined): string {
  if (typeof next !== 'string' || next.length === 0 || next.length > MAX_NEXT_LENGTH) {
    return HOME_PATH;
  }
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return HOME_PATH;
  // Control characters (e.g. tab/newline) can be stripped by browsers into "//".
  if (Array.from(next).some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) {
    return HOME_PATH;
  }
  const pathname = next.split(/[?#]/)[0] ?? '';
  if (pathname === '/' || isPublicPath(pathname)) return HOME_PATH;
  return next;
}

/** Locale-less login URL that returns to `path` after login. */
export function loginPathFor(path: string): string {
  const next = safeNextPath(path);
  return next === HOME_PATH ? LOGIN_PATH : `${LOGIN_PATH}?next=${encodeURIComponent(next)}`;
}
