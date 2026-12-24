'use client';

import type { NavigationTab } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ChevronDownIcon } from '@/components/ui/icons';
import { Link, usePathname } from '@/i18n/navigation';
import { HOME_PATH } from '@/lib/auth-paths';
import { localizedPlural } from '@/lib/labels';
import { COMPACT_NAV_MAX_WIDTH, fitNavTabs } from '@/lib/nav-overflow';
import { objectListPath } from '@/lib/record-list';
import { cn } from '@/lib/utils';

type Props = {
  /** Object tabs from GET /navigation/tabs (already filtered for the user). */
  tabs: NavigationTab[];
  /**
   * Width (px) kept free at the right end for action buttons after the tabs
   * (e.g. the ✏️ "edit tabs" button of milestone 6-A).
   */
  reservedWidth?: number;
};

interface Tab {
  /** `home` or the object API name (test ids: nav-tab-<key>, nav-more-item-<key>). */
  key: string;
  href: string;
  label: string;
  inDevelopment?: boolean;
}

/** What the last measurement found (widths in px). */
interface Metrics {
  widths: number[];
  moreWidth: number;
  available: number;
  compact: boolean;
}

const sameMetrics = (a: Metrics | null, b: Metrics) =>
  a !== null &&
  a.moreWidth === b.moreWidth &&
  a.available === b.available &&
  a.compact === b.compact &&
  a.widths.length === b.widths.length &&
  a.widths.every((w, i) => w === b.widths[i]);

const TAB_CLASS =
  'flex h-11 shrink-0 items-center border-b-[3px] px-3.5 text-sm whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset';

function DevBadge({ title, text }: { title: string; text: string }) {
  return (
    <span
      title={title}
      className="ml-1.5 rounded-lg bg-[#FEF3C7] px-1.5 py-px text-[10px] font-semibold text-[#92400E]"
    >
      {text}
    </span>
  );
}

/**
 * Tab bar under the header (Salesforce): Home and the object tabs on ONE line.
 * The tabs that do not fit go into a 「さらに表示 ▼」 menu at the end; the
 * current page's tab is always in the bar. Phones: Home + 「さらに表示」 only.
 *
 * Widths are measured on hidden copies of the tabs (bold, as the active
 * tab), again when the bar is resized (ResizeObserver), when the labels
 * change (JA/EN switch, tabs added in Setup) and when the web fonts load.
 */
export function AppNav({ tabs: objectTabs, reservedWidth = 0 }: Props) {
  const t = useTranslations('Nav');
  const locale = useLocale();
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);

  const tabs: Tab[] = useMemo(
    () => [
      { key: 'home', href: HOME_PATH, label: t('home') },
      ...objectTabs.map((o) => ({
        key: o.apiName,
        href: objectListPath(o.apiName),
        label: localizedPlural(o, locale),
        inDevelopment: o.inDevelopment,
      })),
    ],
    [objectTabs, locale, t],
  );

  const current = decodeURIComponent(pathname).toLowerCase();
  const isActive = (tab: Tab) => {
    const href = decodeURIComponent(tab.href).toLowerCase();
    return current === href || current.startsWith(`${href}/`);
  };
  const activeIndex = tabs.findIndex(isActive);

  const measure = useCallback(() => {
    const nav = navRef.current;
    const row = rowRef.current;
    const box = measureRef.current;
    if (!nav || !row || !box) return;
    const widths = [...box.querySelectorAll<HTMLElement>('[data-measure-tab]')].map(
      (el) => el.getBoundingClientRect().width,
    );
    const more = box.querySelector<HTMLElement>('[data-measure-more]');
    const next: Metrics = {
      widths,
      moreWidth: more?.getBoundingClientRect().width ?? 0,
      available: row.clientWidth,
      compact: nav.clientWidth < COMPACT_NAV_MAX_WIDTH,
    };
    setMetrics((prev) => (sameMetrics(prev, next) ? prev : next));
  }, []);

  // Labels changed (language switch, tabs added/removed): measure again before painting.
  const labelsKey = tabs.map((tab) => `${tab.label}|${tab.inDevelopment ? 1 : 0}`).join('\n');
  useLayoutEffect(() => {
    measure();
  }, [measure, labelsKey]);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    observer.observe(nav);
    // Inter / Noto Sans JP change the widths once they have loaded.
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [measure]);

  const fit = useMemo(
    () =>
      metrics && metrics.widths.length === tabs.length
        ? fitNavTabs({ ...metrics, reservedWidth, activeIndex })
        : null,
    [metrics, tabs.length, reservedWidth, activeIndex],
  );
  // Before the first measurement (server render): every tab, clipped to one line.
  const visible = fit ? fit.visible.map((i) => tabs[i]!) : tabs;
  const overflow = fit ? fit.overflow.map((i) => tabs[i]!) : [];
  const activeInMenu = overflow.some(isActive);
  const badge = (tab: Tab) =>
    tab.inDevelopment && <DevBadge title={t('devBadgeLabel')} text={t('devBadge')} />;

  return (
    <nav
      ref={navRef}
      aria-label={t('label')}
      data-testid="app-nav"
      data-ready={fit ? 'true' : 'false'}
      className="relative flex border-b border-[#DDDBDA] bg-white px-3"
    >
      <div ref={rowRef} className="flex min-w-0 flex-1 overflow-hidden">
        {visible.map((tab) => {
          const active = isActive(tab);
          return (
            <Link
              key={tab.key}
              href={tab.href}
              data-testid={`nav-tab-${tab.key}`}
              aria-current={active ? 'page' : undefined}
              className={cn(
                TAB_CLASS,
                active
                  ? 'border-primary font-bold text-primary'
                  : 'border-transparent text-[#3E3E3C] hover:text-primary',
              )}
            >
              {tab.label}
              {badge(tab)}
            </Link>
          );
        })}
        {overflow.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              data-testid="nav-more"
              className={cn(
                TAB_CLASS,
                'gap-1',
                activeInMenu
                  ? 'border-primary font-bold text-primary'
                  : 'border-transparent text-[#3E3E3C] hover:text-primary data-[state=open]:text-primary',
              )}
            >
              {t('more')}
              <ChevronDownIcon className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              {overflow.map((tab) => {
                const active = isActive(tab);
                return (
                  <DropdownMenuItem key={tab.key} asChild>
                    <Link
                      href={tab.href}
                      data-testid={`nav-more-item-${tab.key}`}
                      aria-current={active ? 'page' : undefined}
                      className={cn(active && 'font-bold text-primary')}
                    >
                      {tab.label}
                      {badge(tab)}
                    </Link>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* Hidden copies, measured for fitNavTabs() (bold: as wide as the active tab). */}
      <div
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute top-0 left-0 flex h-0 w-max overflow-hidden"
      >
        {tabs.map((tab) => (
          <span key={tab.key} data-measure-tab className={cn(TAB_CLASS, 'font-bold')}>
            {tab.label}
            {badge(tab)}
          </span>
        ))}
        <span data-measure-more className={cn(TAB_CLASS, 'gap-1 font-bold')}>
          {t('more')}
          <ChevronDownIcon className="size-4" />
        </span>
      </div>
    </nav>
  );
}
