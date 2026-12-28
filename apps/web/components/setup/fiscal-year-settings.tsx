'use client';

import {
  fiscalYearOf,
  fiscalYearRange,
  resolveDateRange,
  type TenantSettings,
  tenantToday,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { apiRequest } from '@/lib/api-error';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';
import { StatusMessage, type Status } from './status-message';
import { cardClass, inputClass, labelClass, primaryButtonClass } from './styles';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const slashes = (day: string) => day.replaceAll('-', '/');

/** Setup > Fiscal Year: the start month, with an example that follows the choice. */
export function FiscalYearSettings({ initial }: { initial: TenantSettings }) {
  const t = useTranslations('FiscalYear');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const id = useId();
  const [saved, setSaved] = useState(initial.fiscalYearStartMonth);
  const [month, setMonth] = useState(initial.fiscalYearStartMonth);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  useUnsavedChangesGuard(month !== saved, t('discardConfirm'));

  const today = tenantToday();
  const year = fiscalYearOf(today, month);
  const { from, to } = fiscalYearRange(year, month);
  // The quarters of the year, one after the other.
  const quarters: string[] = [];
  for (let day = from, i = 1; i <= 4; i++) {
    const q = resolveDateRange('THIS_QUARTER', { today: day, fiscalYearStartMonth: month })!;
    quarters.push(`Q${i} ${slashes(q.from).slice(5)}–${slashes(q.to).slice(5)}`);
    day = resolveDateRange('TOMORROW', { today: q.to, fiscalYearStartMonth: month })!.from;
  }
  const monthName = (m: number) =>
    new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(
      Date.UTC(2026, m - 1, 1),
    );

  async function save() {
    setPending(true);
    setStatus(null);
    const result = await apiRequest<TenantSettings>('PUT', '/tenant-settings', {
      locale,
      body: { fiscalYearStartMonth: month },
    });
    setPending(false);
    if (result.ok) {
      setSaved(result.data.fiscalYearStartMonth);
      setStatus({ kind: 'success', text: t('saved') });
      return;
    }
    const { error } = result;
    setStatus({
      kind: 'error',
      text:
        error.code === 'NETWORK'
          ? tCommon('networkError')
          : (error.message ?? tCommon('unknownError')),
    });
  }

  return (
    <>
      <section className={`${cardClass} px-5 py-4`}>
        <h1 className="m-0 text-xl font-bold">{t('pageTitle')}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">{t('description')}</p>
      </section>
      <StatusMessage status={status} />
      <section className={`${cardClass} flex flex-col gap-3 px-5 py-4`}>
        <div className={`${labelClass} max-w-52`}>
          <label htmlFor={id}>{t('startMonth')}</label>
          <select
            id={id}
            className={inputClass}
            value={month}
            disabled={pending}
            aria-describedby={`${id}-example`}
            onChange={(e) => {
              setStatus(null);
              setMonth(Number(e.target.value));
            }}
          >
            {MONTHS.map((m) => (
              <option key={m} value={m}>
                {t('month', { month: m, name: monthName(m) })}
              </option>
            ))}
          </select>
        </div>
        <div id={`${id}-example`} className="text-sm">
          <p className="m-0 font-semibold" data-testid="fiscal-year-example">
            {t('example', { year: String(year), from: slashes(from), to: slashes(to) })}
          </p>
          <p className="mt-1 mb-0 text-[13px] text-muted-foreground">
            {t('quarters', { list: quarters.join(' / ') })}
          </p>
        </div>
        <div className="flex justify-end border-t border-[#E5E5E5] pt-3">
          <button
            type="button"
            className={primaryButtonClass}
            disabled={pending || month === saved}
            onClick={save}
          >
            {pending ? tCommon('saving') : tCommon('save')}
          </button>
        </div>
      </section>
    </>
  );
}
