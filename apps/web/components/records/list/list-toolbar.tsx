'use client';

import {
  type KanbanResponse,
  type ListViewDisplay,
  LIST_VIEW_DISPLAYS,
  type RecordObjectDescribe,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useCurrentUser } from '@/components/current-user';
import { buttonClass, inputClass } from '@/components/setup/styles';
import { Link, useRouter } from '@/i18n/navigation';
import { apiDownload } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import { listViewFieldChoices } from '@/lib/list-view';
import { exportQuery, listHref, type ListState } from '@/lib/record-list';
import { cn } from '@/lib/utils';

type Props = {
  describe: RecordObjectDescribe;
  state: ListState;
  /** The board shown now (its fields may be the defaults). */
  board: KanbanResponse | null;
  /** The view can be shown (else there is nothing to export). */
  usable: boolean;
  onError: (message: string | null) => void;
};

/** テーブル / かんばん, the board's fields, and the CSV export. */
export function ListToolbar({ describe, state, board, usable, onError }: Props) {
  const t = useTranslations('ListToolbar');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const router = useRouter();
  const me = useCurrentUser();
  const [exporting, setExporting] = useState(false);
  const choices = listViewFieldChoices(describe.fields);
  const href = (next: Partial<ListState>) =>
    listHref(describe.apiName, { ...state, cursors: [], skip: 0, ...next });
  const labels: Record<ListViewDisplay, string> = { table: t('table'), kanban: t('kanban') };

  async function exportCsv() {
    setExporting(true);
    onError(null);
    const error = await apiDownload(
      `/records/${encodeURIComponent(describe.apiName)}/export?${exportQuery(state, locale)}`,
      `${describe.apiName}.csv`,
      locale,
    );
    setExporting(false);
    if (error) {
      onError(
        error.code === 'NETWORK'
          ? tCommon('networkError')
          : (error.message ?? tCommon('unknownError')),
      );
    }
  }

  const select = (
    key: 'group' | 'sum',
    label: string,
    value: string,
    options: typeof choices.group,
  ) => (
    <label className="flex items-center gap-1.5 text-[13px] text-[#3E3E3C]">
      {label}
      <select
        className={cn(inputClass, 'h-9 w-40')}
        value={value}
        onChange={(e) => router.push(href({ [key]: e.target.value }))}
      >
        {value === '' && <option value="">—</option>}
        {options.map((f) => (
          <option key={f.apiName} value={f.apiName}>
            {localizedLabel(f, locale)}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {board && select('group', t('groupBy'), board.groupBy, choices.group)}
      {board &&
        choices.sum.length > 0 &&
        select('sum', t('sum'), board.sumField ?? '', choices.sum)}
      <nav aria-label={t('display')} className="flex">
        {LIST_VIEW_DISPLAYS.map((display) => (
          <Link
            key={display}
            href={href({ display })}
            aria-current={state.display === display ? 'true' : undefined}
            className={cn(
              buttonClass,
              'first:rounded-r-none last:-ml-px last:rounded-l-none',
              state.display === display && 'bg-[#E8F1FB] font-semibold text-primary',
            )}
          >
            {labels[display]}
          </Link>
        ))}
      </nav>
      {me?.exportData && (
        <button
          type="button"
          className={buttonClass}
          disabled={exporting || !usable}
          onClick={() => void exportCsv()}
        >
          {exporting ? t('exporting') : t('export')}
        </button>
      )}
    </div>
  );
}
