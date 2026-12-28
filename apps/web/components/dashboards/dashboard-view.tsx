'use client';

import type { Dashboard, DashboardList } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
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
import { type ApiFailure, apiRequest } from '@/lib/api-error';
import { dashboardName, dashboardPath, DASHBOARDS_PATH } from '@/lib/dashboard';
import { setFlashMessage, takeFlashMessage } from '@/lib/flash-message';
import { DashboardGridView } from './dashboard-grid-view';
import { DefaultBadge } from './dashboard-list';
import { RefreshBar } from './refresh-bar';
import { useDashboardResults } from './use-dashboard-results';

/** One dashboard: refresh, edit, make it the default (admins), delete. */
export function DashboardView({ dashboard }: { dashboard: Dashboard }) {
  const t = useTranslations('Dashboards');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const router = useRouter();
  const me = useCurrentUser();
  const { states, running, refresh, updatedAt } = useDashboardResults(dashboard);
  const [status, setStatus] = useState<Status | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pending, setPending] = useState(false);
  const name = dashboardName(dashboard, locale);
  const path = dashboardPath(dashboard.id);
  const isPublic = dashboard.folder === 'public';

  useEffect(() => {
    const flash = takeFlashMessage();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is client-only
    if (flash) setStatus({ kind: 'success', text: flash });
  }, []);

  const showError = (error: ApiFailure) =>
    setStatus({
      kind: 'error',
      text:
        error.code === 'NETWORK'
          ? tCommon('networkError')
          : (error.message ?? tCommon('unknownError')),
    });

  async function makeDefault() {
    setPending(true);
    const r = await apiRequest<DashboardList>('PUT', `${DASHBOARDS_PATH}/default`, {
      locale,
      body: { dashboardId: dashboard.id },
    });
    setPending(false);
    if (!r.ok) return showError(r.error);
    setStatus({ kind: 'success', text: t('defaultSaved', { name }) });
    router.refresh();
  }

  async function remove() {
    setPending(true);
    const r = await apiRequest<null>('DELETE', path, { locale });
    setPending(false);
    setDeleting(false);
    if (!r.ok) return showError(r.error);
    setFlashMessage(t('deleted', { name }));
    router.push(DASHBOARDS_PATH);
    router.refresh();
  }

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 p-5">
      <Link href={DASHBOARDS_PATH} className="text-[13px] text-primary hover:underline">
        ← {t('pageTitle')}
      </Link>
      <section className={`${cardClass} flex flex-wrap items-center gap-3 px-5 py-4`}>
        <div className="min-w-0 flex-[1_1_260px]">
          <h1 className="m-0 text-xl font-bold break-words">
            {name}
            {dashboard.isDefault && <DefaultBadge />}
          </h1>
          {dashboard.description && (
            <p className="mt-1 mb-0 text-[13px] text-muted-foreground">{dashboard.description}</p>
          )}
          <p className="mt-1 mb-0 text-xs text-muted-foreground">{t('runsAsViewer')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RefreshBar updatedAt={updatedAt} running={running} onRefresh={refresh} />
          {dashboard.editable && (
            <Link href={`${path}/edit`} className={buttonClass}>
              {t('edit')}
            </Link>
          )}
          {me?.isAdmin && isPublic && !dashboard.isDefault && (
            <button
              type="button"
              className={buttonClass}
              disabled={pending}
              onClick={() => void makeDefault()}
            >
              {t('makeDefault')}
            </button>
          )}
          {dashboard.editable && (
            <button type="button" className={buttonClass} onClick={() => setDeleting(true)}>
              {t('delete')}
            </button>
          )}
        </div>
      </section>
      <StatusMessage status={status} testId="dashboard-status" />
      <DashboardGridView dashboard={dashboard} states={states} />

      <Dialog open={deleting} onOpenChange={(open) => !pending && setDeleting(open)}>
        <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t(isPublic ? 'deletePublicConfirm' : 'deleteConfirm', { name })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type="button"
              className={buttonClass}
              disabled={pending}
              onClick={() => setDeleting(false)}
            >
              {tCommon('cancel')}
            </button>
            <button
              type="button"
              className={dangerButtonClass}
              disabled={pending}
              onClick={() => void remove()}
            >
              {t(pending ? 'deleting' : 'delete')}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
