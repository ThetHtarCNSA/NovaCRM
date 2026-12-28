'use client';

import { type DashboardList as DashboardListData, REPORT_FOLDERS } from '@novacrm/shared';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import { cardClass, primaryButtonClass, tableClass } from '@/components/setup/styles';
import { Link } from '@/i18n/navigation';
import { dashboardName, dashboardPath, DASHBOARDS_PATH } from '@/lib/dashboard';
import { takeFlashMessage } from '@/lib/flash-message';

/** The two folders: 公開 and 非公開. */
export function DashboardList({ dashboards }: Pick<DashboardListData, 'dashboards'>) {
  const t = useTranslations('Dashboards');
  const tReports = useTranslations('Reports');
  const locale = useLocale();
  const format = useFormatter();
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    const flash = takeFlashMessage();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is client-only
    if (flash) setStatus({ kind: 'success', text: flash });
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 p-5">
      <div className="flex items-center gap-3">
        <h1 className="m-0 flex-1 text-xl font-bold">{t('pageTitle')}</h1>
        <Link href={`${DASHBOARDS_PATH}/new`} className={primaryButtonClass}>
          {t('new')}
        </Link>
      </div>
      <StatusMessage status={status} testId="dashboard-status" />
      {[...REPORT_FOLDERS].reverse().map((folder) => {
        const rows = dashboards.filter((d) => d.folder === folder);
        const isPublic = folder === 'public';
        return (
          <section key={folder} className={cardClass} data-testid={`dashboard-folder-${folder}`}>
            <div className="px-5 py-4">
              <h2 className="m-0 text-base font-bold">
                {t(isPublic ? 'folderPublic' : 'folderPrivate')}
              </h2>
              <p className="mt-1 mb-0 text-[13px] text-muted-foreground">
                {isPublic ? t('publicHint') : tReports('privateHint')}
              </p>
            </div>
            {rows.length === 0 ? (
              <p className="m-0 border-t border-[#E5E5E5] px-5 py-4 text-sm">{t('empty')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th scope="col">{t('name')}</th>
                      {isPublic && <th scope="col">{tReports('owner')}</th>}
                      <th scope="col">{tReports('updatedAt')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((d) => (
                      <tr key={d.id}>
                        <th scope="row" className="font-medium">
                          <Link href={dashboardPath(d.id)} className="text-primary hover:underline">
                            {dashboardName(d, locale)}
                          </Link>
                          {d.isDefault && <DefaultBadge />}
                          {d.description && (
                            <div className="text-xs font-normal text-muted-foreground">
                              {d.description}
                            </div>
                          )}
                        </th>
                        {isPublic && <td>{d.ownerName ?? tReports('sample')}</td>}
                        <td>
                          {format.dateTime(new Date(d.updatedAt), {
                            timeZone: 'Asia/Tokyo',
                            dateStyle: 'medium',
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function DefaultBadge() {
  const t = useTranslations('Dashboards');
  return (
    <span className="ml-2 rounded-lg bg-[#E8F0FA] px-2 py-0.5 text-[11px] font-semibold text-primary">
      {t('default')}
    </span>
  );
}
