'use client';

import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { HOME_PATH, SETUP_PATH } from '@/lib/auth-paths';
import { cn } from '@/lib/utils';

type Props = {
  /** Admin profiles see the Setup tab (the API also refuses others with 403). */
  isAdmin: boolean;
};

/** Tab bar under the header (prototype: Home · objects · Reports · Setup). */
export function AppNav({ isAdmin }: Props) {
  const t = useTranslations('Nav');
  const pathname = usePathname();

  const tabs = [{ href: HOME_PATH, label: t('home') }];
  if (isAdmin) tabs.push({ href: SETUP_PATH, label: t('setup') });

  return (
    <nav aria-label={t('label')} className="flex flex-wrap border-b border-[#DDDBDA] bg-white px-3">
      {tabs.map((tab) => {
        const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex h-11 items-center border-b-[3px] px-3.5 text-sm',
              active
                ? 'border-primary font-bold text-primary'
                : 'border-transparent text-[#3E3E3C] hover:text-primary',
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
