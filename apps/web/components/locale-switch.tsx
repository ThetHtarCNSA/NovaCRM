'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Link, usePathname } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { SEARCH_PATH } from '@/lib/global-search';
import { cn } from '@/lib/utils';

type Props = {
  /** "light": on a white card (login). "dark": on the blue header. */
  variant: 'light' | 'dark';
  /** Query string to keep when switching (e.g. the login page's `next`). */
  query?: Record<string, string>;
};

/** 日本語 / EN toggle that stays on the current page. */
export function LocaleSwitch({ variant, query }: Props) {
  const t = useTranslations('LocaleSwitch');
  const current = useLocale();
  const pathname = usePathname();
  const params = useSearchParams();
  // The search results page keeps its query.
  const searched = pathname === SEARCH_PATH ? params.get('q') : null;

  return (
    <nav
      aria-label={t('label')}
      className={cn(
        'flex overflow-hidden rounded-md border',
        variant === 'light' ? 'border-input' : 'border-white/60',
      )}
    >
      {routing.locales.map((locale) => {
        const active = locale === current;
        return (
          <Link
            key={locale}
            href={{ pathname, query: query ?? (searched ? { q: searched } : undefined) }}
            locale={locale}
            lang={locale}
            aria-current={active ? 'true' : undefined}
            className={cn(
              'flex h-8 items-center px-2.5 text-xs transition-colors',
              variant === 'light' &&
                (active ? 'bg-primary text-primary-foreground' : 'bg-white hover:bg-muted'),
              variant === 'dark' &&
                (active ? 'bg-white text-primary' : 'text-white hover:bg-white/15'),
            )}
          >
            {t(locale)}
          </Link>
        );
      })}
    </nav>
  );
}
