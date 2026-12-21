import { setRequestLocale } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AppHeader } from '@/components/app-header';
import { AppNav } from '@/components/app-nav';
import { redirect } from '@/i18n/navigation';
import { LOGIN_PATH } from '@/lib/auth-paths';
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

  const me = await getCurrentUser();
  if (!me) return redirect({ href: LOGIN_PATH, locale });

  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader user={me.user} />
      <AppNav isAdmin={me.profile.isAdmin} />
      <main className="flex-1">{children}</main>
    </div>
  );
}
