'use client';

import type { Report, ReportDashboardUsage, ReportResult } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { useCurrentUser } from '@/components/current-user';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import { buttonClass, cardClass, dangerButtonClass } from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Link, useRouter } from '@/i18n/navigation';
import { type ApiFailure, apiDownload, apiRequest } from '@/lib/api-error';
import { dashboardName } from '@/lib/dashboard';
import { setFlashMessage, takeFlashMessage } from '@/lib/flash-message';
import { reportName, reportPath, REPORTS_PATH, reportTypeLabel } from '@/lib/report';
import { ReportResultView } from './report-result';

/** A saved report: runs it on open; refresh, edit, clone, CSV and delete. */
export function ReportView({ report }: { report: Report }) {
  const t = useTranslations('Reports');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const router = useRouter();
  const me = useCurrentUser();
  const [result, setResult] = useState<ReportResult | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [running, setRunning] = useState(report.status === 'ok');
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pending, setPending] = useState(false);
  /** Dashboards that use the report; null = not known (yet). */
  const [usage, setUsage] = useState<ReportDashboardUsage | null>(null);
  const name = reportName(report, locale);
  const path = reportPath(report.id);

  const messageOf = useCallback(
    (error: ApiFailure) =>
      error.code === 'NETWORK'
        ? tCommon('networkError')
        : (error.message ?? tCommon('unknownError')),
    [tCommon],
  );
  const fetchResult = useCallback(
    () => apiRequest<ReportResult>('GET', `${path}/run?locale=${locale}`, { locale }),
    [path, locale],
  );

  useEffect(() => {
    const flash = takeFlashMessage();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is client-only
    if (flash) setStatus({ kind: 'success', text: flash });
  }, []);

  useEffect(() => {
    if (report.status !== 'ok') return;
    let stale = false;
    void fetchResult().then((r) => {
      if (stale) return;
      setRunning(false);
      if (r.ok) setResult(r.data);
      else setStatus({ kind: 'error', text: messageOf(r.error) });
    });
    return () => {
      stale = true;
    };
  }, [report.status, fetchResult, messageOf]);

  async function refresh() {
    setRunning(true);
    setStatus(null);
    const r = await fetchResult();
    setRunning(false);
    if (r.ok) setResult(r.data);
    else setStatus({ kind: 'error', text: messageOf(r.error) });
  }

  async function exportCsv() {
    setExporting(true);
    setStatus(null);
    const error = await apiDownload(`${path}/export?locale=${locale}`, `${name}.csv`, locale);
    setExporting(false);
    if (error) setStatus({ kind: 'error', text: messageOf(error) });
  }

  function askDelete() {
    setUsage(null);
    setDeleting(true);
    void apiRequest<ReportDashboardUsage>('GET', `${path}/dashboards`, { locale }).then((r) => {
      if (r.ok) setUsage(r.data);
    });
  }

  async function remove() {
    setPending(true);
    const r = await apiRequest<null>('DELETE', path, { locale });
    setPending(false);
    setDeleting(false);
    if (!r.ok) return setStatus({ kind: 'error', text: messageOf(r.error) });
    setFlashMessage(t('deleted', { name }));
    router.push(REPORTS_PATH);
  }

  const usable = report.status === 'ok';
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 p-5">
      <Link href={REPORTS_PATH} className="text-[13px] text-primary hover:underline">
        ← {t('pageTitle')}
      </Link>
      <section className={`${cardClass} flex flex-wrap items-center gap-3 px-5 py-4`}>
        <div className="min-w-0 flex-[1_1_260px]">
          <div className="text-xs text-muted-foreground">{reportTypeLabel(report, locale, t)}</div>
          <h1 className="m-0 text-xl font-bold break-words">{name}</h1>
          {report.description && (
            <p className="mt-1 mb-0 text-[13px] text-muted-foreground">{report.description}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {usable && (
            <button type="button" className={buttonClass} disabled={running} onClick={refresh}>
              {t('refresh')}
            </button>
          )}
          {report.editable && (
            <Link href={`${path}/edit`} className={buttonClass}>
              {t('edit')}
            </Link>
          )}
          <Link href={`${REPORTS_PATH}/new?from=${report.id}`} className={buttonClass}>
            {t('copy')}
          </Link>
          {me?.exportData && usable && (
            <button type="button" className={buttonClass} disabled={exporting} onClick={exportCsv}>
              {exporting ? t('exporting') : t('export')}
            </button>
          )}
          {report.editable && (
            <button type="button" className={buttonClass} onClick={askDelete}>
              {t('delete')}
            </button>
          )}
        </div>
      </section>
      <StatusMessage status={status} testId="report-status" />
      {!usable && (
        <p role="alert" className={`${cardClass} m-0 px-5 py-6 text-sm text-[#92400E]`}>
          {report.status === 'needs_fix' ? t('needsFix') : t('noAccess')}
        </p>
      )}
      {running && !result && <p className="m-0 text-sm text-muted-foreground">{t('running')}</p>}
      {result && <ReportResultView result={result} />}

      <Dialog open={deleting} onOpenChange={(open) => !pending && setDeleting(open)}>
        <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t(report.folder === 'public' ? 'deletePublicConfirm' : 'deleteConfirm', { name })}
            </DialogDescription>
          </DialogHeader>
          {usage !== null && usage.count > 0 && (
            <div role="alert" className="text-[13px] text-[#92400E]">
              <p className="m-0">{t('usedByDashboards', { count: usage.count })}</p>
              <ul className="mt-1 mb-0 pl-5">
                {usage.dashboards.map((d) => (
                  <li key={d.id}>{dashboardName(d, locale)}</li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <button
              type="button"
              className={buttonClass}
              disabled={pending}
              onClick={() => setDeleting(false)}
            >
              {tCommon('cancel')}
            </button>
            <button type="button" className={dangerButtonClass} disabled={pending} onClick={remove}>
              {pending ? t('deleting') : t('delete')}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
