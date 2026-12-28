'use client';

import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import {
  SETUP_FISCAL_YEAR_PATH,
  SETUP_NAVIGATION_PATH,
  SETUP_OBJECTS_PATH,
  SETUP_PERMISSIONS_PATH,
  SETUP_USERS_PATH,
} from '@/lib/auth-paths';
import { cn } from '@/lib/utils';

/** Left menu of Setup (prototype order: Object Manager, Users, Roles & Permissions), then Navigation and Fiscal Year. */
export function SetupNav() {
  const t = useTranslations('Setup');
  const pathname = usePathname();
  const items = [
    { href: SETUP_OBJECTS_PATH, label: t('objects') },
    { href: SETUP_USERS_PATH, label: t('users') },
    { href: SETUP_PERMISSIONS_PATH, label: t('permissions') },
    { href: SETUP_NAVIGATION_PATH, label: t('navigation') },
    { href: SETUP_FISCAL_YEAR_PATH, label: t('fiscalYear') },
  ];

  return (
    <nav
      aria-label={t('menuLabel')}
      className="flex max-w-[260px] flex-[1_1_220px] flex-col gap-0.5 rounded-lg border border-[#DDDBDA] bg-card p-2"
    >
      <div className="px-2.5 py-2 font-bold">{t('title')}</div>
      {items.map((item) => {
        // Object Manager stays selected on its sub-pages (/setup/objects/…).
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex h-10 items-center rounded-md px-2.5 text-sm',
              active ? 'bg-[#E8F0FA] font-bold text-primary' : 'text-[#3E3E3C] hover:bg-muted',
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
