import type { Navigation } from '@novacrm/shared';
import { setRequestLocale } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AppHeader } from '@/components/app-header';
import { AppNav } from '@/components/app-nav';
import { CurrentUserProvider } from '@/components/current-user';
import { redirect } from '@/i18n/navigation';
import { LOGIN_PATH } from '@/lib/auth-paths';
import { apiGet } from '@/lib/server-api';
import { getCurrentUser } from '@/lib/session';

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

/**
 * Every page in the (app) group needs a valid session. The proxy already
 * redirects requests without a cookie; this checks the session with the API
 * (expired, revoked or forged cookies end up here).
 */
export default async function AppLayout({ children, params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  // Both in parallel: without a valid session the tabs call (401) also redirects to login.
  // The navigation holds the objects the user may open, in their order (refreshed by router.refresh() after Setup changes).
  const [me, navigation] = await Promise.all([
    getCurrentUser(),
    apiGet<Navigation>('/navigation/tabs', locale),
  ]);
  if (!me) return redirect({ href: LOGIN_PATH, locale });

  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader user={me.user} isAdmin={me.profile.isAdmin} />
      <AppNav navigation={navigation} />
      <main className="flex-1">
        <CurrentUserProvider
          user={{
            ...me.user,
            editActivities: me.profile.editActivities,
            exportData: me.profile.exportData,
            isAdmin: me.profile.isAdmin,
          }}
        >
          {children}
        </CurrentUserProvider>
      </main>
    </div>
  );
}
