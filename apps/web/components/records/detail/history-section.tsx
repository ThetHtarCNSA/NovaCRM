'use client';

import type { RecordHistoryResponse } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { buttonClass, cardClass, tableClass } from '@/components/setup/styles';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import { type HistoryValue, historyChange } from '@/lib/record-detail';
import { formatDateTime, historyPath } from '@/lib/record-extras';

type Props = { objectApiName: string; recordId: string; initial: RecordHistoryResponse };

/**
 * 項目履歴 (newest first): date, field, user and old → new. The page gives it a
 * new `key` when the history changed, so it starts again from the first rows.
 */
export function HistorySection({ objectApiName, recordId, initial }: Props) {
  const t = useTranslations('RecordHistory');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const [entries, setEntries] = useState(initial.entries);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadMore() {
    if (!cursor || pending) return;
    setPending(true);
    setError(null);
    const result = await apiRequest<RecordHistoryResponse>(
      'GET',
      historyPath(objectApiName, recordId, locale, cursor),
      { locale },
    );
    setPending(false);
    if (!result.ok) {
      setError(
        result.error.code === 'NETWORK'
          ? tCommon('networkError')
          : (result.error.message ?? tCommon('unknownError')),
      );
      return;
    }
    setEntries((shown) => [...shown, ...result.data.entries]);
    setCursor(result.data.nextCursor);
  }

  const valueText = (value: HistoryValue) =>
    value.kind === 'text' ? value.text : t(value.kind === 'blank' ? 'blank' : 'hidden');

  return (
    <section
      className={`${cardClass} flex flex-col gap-3 px-5 py-4`}
      aria-labelledby="record-history-heading"
      data-testid="record-history"
    >
      <h2 id="record-history-heading" className="m-0 text-base font-bold">
        {t('title')}
      </h2>
      {entries.length === 0 ? (
        <p className="m-0 text-[13px] text-[#5C5C5C]">{t('empty')}</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className={`${tableClass} min-w-[560px]`}>
            <thead>
              <tr>
                <th scope="col" className="w-[22%]">
                  {t('date')}
                </th>
                <th scope="col" className="w-[20%]">
                  {t('field')}
                </th>
                <th scope="col" className="w-[18%]">
                  {t('user')}
                </th>
                <th scope="col">{t('change')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const change = historyChange(entry, locale);
                return (
                  <tr key={entry.id} data-testid="history-row">
                    <td>{formatDateTime(entry.at, locale)}</td>
                    <td>{entry.field ? localizedLabel(entry.field, locale) : ''}</td>
                    <td>{entry.user.name}</td>
                    <td className="whitespace-pre-wrap break-words">
                      {change.kind === 'message' && change.text}
                      {change.kind === 'changed' && t('changed')}
                      {change.kind === 'values' && (
                        <>
                          <span className="sr-only">{t('from')}: </span>
                          <span>{valueText(change.from)}</span>
                          <span aria-hidden="true"> → </span>
                          <span className="sr-only"> {t('to')}: </span>
                          <span>{valueText(change.to)}</span>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {error && (
        <p role="alert" className="m-0 text-[13px] text-destructive">
          {error}
        </p>
      )}
      {cursor && (
        <button
          type="button"
          className={`${buttonClass} self-center`}
          onClick={() => void loadMore()}
          disabled={pending}
        >
          {pending ? t('loading') : t('more')}
        </button>
      )}
    </section>
  );
}
