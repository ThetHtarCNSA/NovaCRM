'use client';

import type { Dashboard, DashboardList } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useId, useState } from 'react';
import { DashboardGridView } from '@/components/dashboards/dashboard-grid-view';
import { RefreshBar } from '@/components/dashboards/refresh-bar';
import { useDashboardResults } from '@/components/dashboards/use-dashboard-results';
import { cardClass, inputClass } from '@/components/setup/styles';
import { Link, useRouter } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import { dashboardName, dashboardPath, DASHBOARDS_PATH } from '@/lib/dashboard';
import { cn } from '@/lib/utils';

/** Home: the chosen dashboard (or the tenant's default), with the choice of another one. */
export function HomeDashboard({
  list,
  dashboard,
}: {
  list: DashboardList;
  dashboard: Dashboard | null;
}) {
  const t = useTranslations('Dashboards');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const router = useRouter();
  const id = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const standard = list.dashboards.find((d) => d.isDefault);

  async function choose(dashboardId: string) {
    setPending(true);
    setError(null);
    const result = await apiRequest<DashboardList>('PUT', `${DASHBOARDS_PATH}/home`, {
      locale,
      body: { dashboardId: dashboardId || null },
    });
    setPending(false);
    if (result.ok) return router.refresh();
    setError(
      result.error.code === 'NETWORK'
        ? tCommon('networkError')
        : (result.error.message ?? tCommon('unknownError')),
    );
  }

  const select = (
    <div className="flex min-w-0 flex-[1_1_240px] items-center gap-2">
      <label htmlFor={id} className="text-[13px] whitespace-nowrap">
        {t('choose')}
      </label>
      <select
        id={id}
        className={cn(inputClass, 'h-9 max-w-xs min-w-0')}
        value={list.chosenId ?? ''}
        disabled={pending}
        onChange={(e) => void choose(e.target.value)}
      >
        <option value="">
          {standard
            ? t('followDefault', { name: dashboardName(standard, locale) })
            : t('noDefault')}
        </option>
        {list.dashboards.map((d) => (
          <option key={d.id} value={d.id}>
            {dashboardName(d, locale)}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <section
      aria-label={t('home')}
      className="flex min-w-0 flex-col gap-3"
      data-testid="home-dashboard"
    >
      {error && (
        <p role="alert" className="m-0 text-[13px] text-destructive">
          {error}
        </p>
      )}
      {dashboard ? (
        <Results key={`${dashboard.id}|${dashboard.updatedAt}`} dashboard={dashboard}>
          {select}
        </Results>
      ) : (
        <>
          {select}
          <p className={`${cardClass} m-0 px-5 py-6 text-sm`}>{t('noneOnHome')}</p>
        </>
      )}
    </section>
  );
}

function Results({ dashboard, children }: { dashboard: Dashboard; children: ReactNode }) {
  const t = useTranslations('Dashboards');
  const locale = useLocale();
  // router.refresh() gives a new object each time; the numbers are only loaded again for another version.
  const [shown] = useState(dashboard);
  const { states, running, refresh, updatedAt } = useDashboardResults(shown);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {children}
        <RefreshBar updatedAt={updatedAt} running={running} onRefresh={refresh} />
      </div>
      <h2 className="sr-only">{dashboardName(shown, locale)}</h2>
      <DashboardGridView dashboard={shown} states={states} />
      <p className="m-0 text-xs text-muted-foreground">
        {t('runsAsViewer')}{' '}
        <Link href={dashboardPath(shown.id)} className="text-primary hover:underline">
          {t('open')}
        </Link>
      </p>
    </>
  );
}
