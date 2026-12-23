'use client';

import type { NavigationTab } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { HOME_PATH, SETUP_PATH } from '@/lib/auth-paths';
import { localizedPlural } from '@/lib/labels';
import { objectListPath } from '@/lib/record-list';
import { cn } from '@/lib/utils';

type Props = {
  /** Admin profiles see the Setup tab (the API also refuses others with 403). */
  isAdmin: boolean;
  /** Object tabs from GET /navigation/tabs (already filtered for the user). */
  tabs: NavigationTab[];
};

interface Tab {
  href: string;
  label: string;
  inDevelopment?: boolean;
  testId: string;
}

/** Tab bar under the header (prototype: Home · objects · Setup). */
export function AppNav({ isAdmin, tabs: objectTabs }: Props) {
  const t = useTranslations('Nav');
  const locale = useLocale();
  const pathname = usePathname();

  const tabs: Tab[] = [
    { href: HOME_PATH, label: t('home'), testId: 'nav-tab-home' },
    ...objectTabs.map((o) => ({
      href: objectListPath(o.apiName),
      label: localizedPlural(o, locale),
      inDevelopment: o.inDevelopment,
      testId: `nav-tab-${o.apiName}`,
    })),
  ];
  if (isAdmin) tabs.push({ href: SETUP_PATH, label: t('setup'), testId: 'nav-tab-setup' });

  const current = decodeURIComponent(pathname).toLowerCase();
  return (
    <nav aria-label={t('label')} className="flex flex-wrap border-b border-[#DDDBDA] bg-white px-3">
      {tabs.map((tab) => {
        const href = decodeURIComponent(tab.href).toLowerCase();
        const active = current === href || current.startsWith(`${href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            data-testid={tab.testId}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex h-11 items-center border-b-[3px] px-3.5 text-sm',
              active
                ? 'border-primary font-bold text-primary'
                : 'border-transparent text-[#3E3E3C] hover:text-primary',
            )}
          >
            {tab.label}
            {tab.inDevelopment && (
              <span
                title={t('devBadgeLabel')}
                className="ml-1.5 rounded-lg bg-[#FEF3C7] px-1.5 py-px text-[10px] font-semibold text-[#92400E]"
              >
                {t('devBadge')}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
