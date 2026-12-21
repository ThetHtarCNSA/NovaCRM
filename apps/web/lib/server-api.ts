import { cookies } from 'next/headers';
import { redirect } from '@/i18n/navigation';
import { apiUrl } from './api-url';
import { HOME_PATH, LOGIN_PATH, SESSION_COOKIE_NAMES } from './auth-paths';

/** Non-2xx response of a server-side API call. */
export class ServerApiError extends Error {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super(`GET ${path} failed with status ${status}`);
    this.name = 'ServerApiError';
  }
}

/** The request's session cookie(s) as a Cookie header ('' when there is none). */
export async function sessionCookieHeader(): Promise<string> {
  const store = await cookies();
  return SESSION_COOKIE_NAMES.flatMap((name) => {
    const value = store.get(name)?.value;
    return value ? [`${name}=${value}`] : [];
  }).join('; ');
}

/**
 * GET from the API in a Server Component, forwarding the user's session
 * cookie. 401 (session ended meanwhile) redirects to the login page, 403 to
 * home; any other non-2xx status throws ServerApiError.
 */
export async function apiGet<T>(path: string, locale: string): Promise<T> {
  const res = await fetch(`${apiUrl()}${path}`, {
    headers: {
      cookie: await sessionCookieHeader(),
      accept: 'application/json',
      'accept-language': locale,
    },
    cache: 'no-store',
  });
  if (res.status === 401) return redirect({ href: LOGIN_PATH, locale });
  if (res.status === 403) return redirect({ href: HOME_PATH, locale });
  if (!res.ok) throw new ServerApiError(res.status, path);
  return (await res.json()) as T;
}
