'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { LOGIN_PATH } from '@/lib/auth-paths';

/** Ends the session (POST /auth/logout) and returns to the login page. */
export function LogoutButton() {
  const t = useTranslations('Header');
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function onClick() {
    setPending(true);
    try {
      // The API clears the cookie. A 401 (already expired) is fine too.
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        credentials: 'same-origin',
      });
    } catch {
      // Network error: still leave; the protected layout re-checks the session.
    }
    router.replace(LOGIN_PATH);
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className="text-[13px] text-white hover:underline disabled:opacity-70"
    >
      {t('logout')}
    </button>
  );
}
