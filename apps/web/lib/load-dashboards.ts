import type { Dashboard, DashboardList } from '@novacrm/shared';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { dashboardPath } from './dashboard';
import { apiGet, ServerApiError } from './server-api';

/* Server Component loaders of the dashboard pages and the home page. */

export const loadDashboards = (locale: string) =>
  apiGet<DashboardList>(`/dashboards?locale=${encodeURIComponent(locale)}`, locale);

/** A dashboard that is gone or private to somebody else is a 404 page. */
export const loadDashboard = cache(async (id: string, locale: string): Promise<Dashboard> => {
  try {
    return await apiGet<Dashboard>(
      `${dashboardPath(id)}?locale=${encodeURIComponent(locale)}`,
      locale,
    );
  } catch (error) {
    if (error instanceof ServerApiError && [400, 404].includes(error.status)) notFound();
    throw error;
  }
});
