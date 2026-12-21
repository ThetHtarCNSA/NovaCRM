import { setRequestLocale } from 'next-intl/server';
import type { ReactNode } from 'react';
import { SetupNav } from '@/components/setup/setup-nav';
import { requireAdmin } from '@/lib/require-admin';

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

/**
 * Setup is for admin profiles only. Others are sent home (the Setup tab is
 * hidden for them, and the Setup APIs answer 403 anyway).
 */
export default async function SetupLayout({ children, params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  await requireAdmin(locale);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-start gap-4 p-5">
      <SetupNav />
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">{children}</div>
    </div>
  );
}
