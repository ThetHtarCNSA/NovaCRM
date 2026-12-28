'use client';

import type { Dashboard, DashboardComponentResult } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '@/lib/api-error';
import { dashboardPath, lastUpdated, RUN_CONCURRENCY, runLimited } from '@/lib/dashboard';

export interface ComponentState {
  data: DashboardComponentResult | null;
  error: string | null;
}

/**
 * Runs every component of a dashboard, each on its own: a slow or refused one
 * does not stop the others. `refresh` skips the 5-minute cache of the API; the
 * old numbers stay until the new ones are there.
 */
export function useDashboardResults(dashboard: Dashboard) {
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const [states, setStates] = useState<Record<string, ComponentState>>({});
  const [running, setRunning] = useState(true);
  /** Results of an older run are dropped. */
  const generation = useRef(0);

  const load = useCallback(
    async (refresh: boolean) => {
      const current = ++generation.current;
      const usable = dashboard.components.filter((c) => c.status === 'ok');
      await runLimited(usable, RUN_CONCURRENCY, async ({ id }) => {
        if (generation.current !== current) return;
        const query = new URLSearchParams({ locale, ...(refresh ? { refresh: '1' } : {}) });
        const result = await apiRequest<DashboardComponentResult>(
          'GET',
          `${dashboardPath(dashboard.id)}/components/${id}/run?${query}`,
          { locale },
        );
        if (generation.current !== current) return;
        const state = result.ok
          ? { data: result.data, error: null }
          : {
              data: null,
              error:
                result.error.code === 'NETWORK'
                  ? tCommon('networkError')
                  : (result.error.message ?? tCommon('unknownError')),
            };
        setStates((s) => ({ ...s, [id]: state }));
      });
      if (generation.current === current) setRunning(false);
    },
    [dashboard, locale, tCommon],
  );

  useEffect(() => {
    void load(false);
    const counter = generation;
    return () => {
      counter.current++;
    };
  }, [load]);

  const refresh = () => {
    setRunning(true);
    void load(true);
  };
  const updatedAt = lastUpdated(Object.values(states).flatMap((s) => s.data ?? []));
  return { states, running, refresh, updatedAt };
}
