'use client';

import type { FieldDetail, RollUpRecalcState } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { apiRequest } from '@/lib/api-error';
import { isRecalculating, ROLL_UP_POLL_MS } from '@/lib/roll-up-recalc';
import { cn } from '@/lib/utils';
import { buttonClass } from '../styles';

type Props = {
  objectApiName: string;
  field: FieldDetail;
};

const badgeClass =
  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold';
const BADGE: Record<RollUpRecalcState['status'], string> = {
  pending: 'bg-[#FFF4E5] text-[#8C4B02]',
  running: 'bg-[#FFF4E5] text-[#8C4B02]',
  ready: 'bg-[#E6F4F1] text-[#0F5E54]',
  failed: 'bg-[#FDECEA] text-[#B3261E]',
};

/**
 * Roll-up summary field page: state of the background recalculation of every
 * master record (再計算中 until ready, polled), and the 再計算 action.
 */
export function RollUpRecalcPanel({ objectApiName, field }: Props) {
  const t = useTranslations('FieldDetail.recalc');
  const locale = useLocale();
  const [state, setState] = useState<RollUpRecalcState | undefined>(field.rollUpRecalc);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const path = `/metadata/objects/${encodeURIComponent(objectApiName)}/fields/${encodeURIComponent(field.apiName)}`;
  const busy = isRecalculating(state);

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(async () => {
      const res = await apiRequest<FieldDetail>('GET', path, { locale });
      if (res.ok) setState(res.data.rollUpRecalc);
    }, ROLL_UP_POLL_MS);
    return () => clearInterval(timer);
  }, [busy, path, locale]);

  if (!state) return null;

  async function recalculate() {
    setSending(true);
    setError(null);
    const res = await apiRequest<FieldDetail>('POST', `${path}/recalculate`, { locale });
    setSending(false);
    if (res.ok) setState(res.data.rollUpRecalc);
    else setError(res.error.message ?? t('requestFailed'));
  }

  const finished =
    state.finishedAt &&
    new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'ja-JP', {
      timeZone: 'Asia/Tokyo',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(state.finishedAt));

  return (
    <div
      className="flex flex-wrap items-center gap-3 rounded-md border border-[#E5E5E5] bg-[#FAFAF9] px-3 py-2 text-[13px]"
      data-testid="rollup-recalc"
    >
      <span className="text-muted-foreground">{t('label')}</span>
      <span
        className={cn(badgeClass, BADGE[state.status])}
        role="status"
        aria-live="polite"
        data-testid="rollup-recalc-status"
      >
        {busy && (
          <span
            aria-hidden="true"
            className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent"
          />
        )}
        {t(`status.${state.status}`)}
      </span>
      {state.status === 'ready' && finished && (
        <span className="text-muted-foreground">{t('finishedAt', { time: finished })}</span>
      )}
      {state.status === 'failed' && (
        <span className="text-destructive" data-testid="rollup-recalc-error">
          {t('failedHint')}
          {state.error ? `（${state.error}）` : ''}
        </span>
      )}
      <button
        type="button"
        className={cn(buttonClass, 'ml-auto')}
        onClick={recalculate}
        disabled={busy || sending}
      >
        {t('recalculate')}
      </button>
      {error && (
        <span className="w-full text-destructive" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
