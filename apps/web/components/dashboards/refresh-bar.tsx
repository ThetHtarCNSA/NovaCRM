'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { buttonClass } from '@/components/setup/styles';

/** 「最終更新: hh:mm」 and 「更新」 (runs the reports again, without the cache). */
export function RefreshBar({
  updatedAt,
  running,
  onRefresh,
}: {
  updatedAt: string | null;
  running: boolean;
  onRefresh: () => void;
}) {
  const t = useTranslations('Dashboards');
  const format = useFormatter();
  return (
    <>
      <span
        aria-live="polite"
        data-testid="dashboard-updated"
        className="text-[13px] text-muted-foreground"
      >
        {updatedAt &&
          t('lastUpdated', {
            time: format.dateTime(new Date(updatedAt), {
              timeZone: 'Asia/Tokyo',
              hour: '2-digit',
              minute: '2-digit',
              hourCycle: 'h23',
            }),
          })}
      </span>
      <button type="button" className={buttonClass} disabled={running} onClick={onRefresh}>
        {t(running ? 'refreshing' : 'refresh')}
      </button>
    </>
  );
}
