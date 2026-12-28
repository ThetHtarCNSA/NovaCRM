'use client';

import { REPORT_FOLDERS, type ReportSummary } from '@novacrm/shared';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import { cardClass, primaryButtonClass, tableClass } from '@/components/setup/styles';
import { Link } from '@/i18n/navigation';
import { takeFlashMessage } from '@/lib/flash-message';
import { reportName, reportPath, REPORTS_PATH, reportTypeLabel } from '@/lib/report';

/** The two folders: 公開 and 非公開. */
export function ReportList({ reports }: { reports: ReportSummary[] }) {
  const t = useTranslations('Reports');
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
        <Link href={`${REPORTS_PATH}/new`} className={primaryButtonClass}>
          {t('new')}
        </Link>
      </div>
      <StatusMessage status={status} testId="report-status" />
      {[...REPORT_FOLDERS].reverse().map((folder) => {
        const rows = reports.filter((r) => r.folder === folder);
        const isPublic = folder === 'public';
        return (
          <section key={folder} className={cardClass} data-testid={`report-folder-${folder}`}>
            <div className="px-5 py-4">
              <h2 className="m-0 text-base font-bold">
                {t(isPublic ? 'folderPublic' : 'folderPrivate')}
              </h2>
              <p className="mt-1 mb-0 text-[13px] text-muted-foreground">
                {t(isPublic ? 'publicHint' : 'privateHint')}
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
                      <th scope="col">{t('type')}</th>
                      <th scope="col">{t('format')}</th>
                      {isPublic && <th scope="col">{t('owner')}</th>}
                      <th scope="col">{t('updatedAt')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <th scope="row" className="font-medium">
                          <Link href={reportPath(r.id)} className="text-primary hover:underline">
                            {reportName(r, locale)}
                          </Link>
                          {r.description && (
                            <div className="text-xs font-normal text-muted-foreground">
                              {r.description}
                            </div>
                          )}
                        </th>
                        <td>{reportTypeLabel(r, locale, t)}</td>
                        <td>{t(r.format)}</td>
                        {isPublic && <td>{r.ownerName ?? t('sample')}</td>}
                        <td>
                          {format.dateTime(new Date(r.updatedAt), {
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
