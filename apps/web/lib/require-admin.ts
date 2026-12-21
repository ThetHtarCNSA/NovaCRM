import type { AuthMe } from '@novacrm/shared';
import { redirect } from '@/i18n/navigation';
import { HOME_PATH, LOGIN_PATH } from './auth-paths';
import { getCurrentUser } from './session';

/**
 * Server Components of Setup: returns the signed-in admin, or redirects
 * (no session → login, not an admin → home). Layouts and pages render in
 * parallel, so every Setup page calls this before fetching admin-only APIs.
 */
export async function requireAdmin(locale: string): Promise<AuthMe> {
  const me = await getCurrentUser();
  if (!me) return redirect({ href: LOGIN_PATH, locale });
  if (!me.profile.isAdmin) return redirect({ href: HOME_PATH, locale });
  return me;
}
