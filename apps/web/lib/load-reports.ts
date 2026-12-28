import type { Report, ReportSummary, ReportType } from '@novacrm/shared';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { loadDescribe } from './load-records';
import { reportPath, type ReportTarget } from './report';
import { apiGet, ServerApiError } from './server-api';

/* Server Component loaders of the report pages. */

export const loadReports = (locale: string) =>
  apiGet<ReportSummary[]>(`/reports?locale=${encodeURIComponent(locale)}`, locale);

export const loadReportTypes = (locale: string) => apiGet<ReportType[]>('/reports/types', locale);

/** A report that is gone, private to somebody else or on a hidden object is a 404 page. */
export const loadReport = cache(async (id: string, locale: string): Promise<Report> => {
  try {
    return await apiGet<Report>(`${reportPath(id)}?locale=${encodeURIComponent(locale)}`, locale);
  } catch (error) {
    if (error instanceof ServerApiError && [400, 404].includes(error.status)) notFound();
    throw error;
  }
});

/** What the builder needs to know about the report's objects. */
export async function loadBuilder(target: ReportTarget, locale: string) {
  const types = await loadReportTypes(locale);
  const same = (a: string | undefined, b: string | null) =>
    (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
  const type = types.find(
    (t) =>
      same(t.object.apiName, target.objectApiName) &&
      same(t.relationship?.apiName, target.relationship),
  );
  if (!type) return null;
  const [main, parent] = await Promise.all([
    loadDescribe(type.object.apiName, locale),
    type.parent ? loadDescribe(type.parent.apiName, locale) : null,
  ]);
  return {
    target: {
      objectApiName: type.object.apiName,
      relationship: type.relationship?.apiName ?? null,
      join: type.relationship ? target.join : ('inner' as const),
    },
    main,
    parent,
  };
}
