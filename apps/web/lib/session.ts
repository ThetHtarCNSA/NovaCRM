import type { AuthMe } from '@novacrm/shared';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { apiUrl } from './api-url';
import { SESSION_COOKIE_NAMES } from './auth-paths';

/**
 * The signed-in user for the current request, or null when there is no valid
 * session. Server Components only: forwards the session cookie to
 * GET /auth/me. Cached per request, so a layout and its page share one call.
 */
export const getCurrentUser = cache(async (): Promise<AuthMe | null> => {
  const store = await cookies();
  const cookieHeader = SESSION_COOKIE_NAMES.flatMap((name) => {
    const value = store.get(name)?.value;
    return value ? [`${name}=${value}`] : [];
  }).join('; ');
  if (!cookieHeader) return null;

  const res = await fetch(`${apiUrl()}/auth/me`, {
    headers: { cookie: cookieHeader, accept: 'application/json' },
    cache: 'no-store',
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`GET /auth/me failed with status ${res.status}`);
  return (await res.json()) as AuthMe;
});
