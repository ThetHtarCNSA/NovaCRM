'use client';

import type { ObjectDetail, PageLayoutSummary } from '@novacrm/shared';
import { getFieldType } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import {
  isLayoutChanged,
  isLockedInLayout,
  type LayoutRow,
  layoutBody,
  moveLayoutRow,
  toggleLayoutRow,
} from '@/lib/page-layout';
import { cn } from '@/lib/utils';
import { buttonClass, cardClass, primaryButtonClass } from '../styles';
import type { Status } from '../status-message';

type Props = {
  object: ObjectDetail;
  saved: LayoutRow[];
  rows: LayoutRow[];
  onChange: (rows: LayoutRow[]) => void;
  onSaved: (layout: PageLayoutSummary) => void;
  onStatus: (status: Status | null) => void;
};

const smallButtonClass = `${buttonClass} h-[30px] px-2.5`;

/**
 * Page Layout tab: show/hide each field and change the order with ↑ ↓,
 * then save (PUT /metadata/objects/:apiName/layout). The edited rows live in
 * the parent so it can ask before switching tabs with unsaved changes.
 */
export function LayoutEditor({ object, saved, rows, onChange, onSaved, onStatus }: Props) {
  const t = useTranslations('ObjectDetail');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const ids = useId();
  const [pending, setPending] = useState(false);
  const dirty = isLayoutChanged(saved, rows);

  async function save() {
    if (pending) return;
    setPending(true);
    onStatus(null);
    const result = await apiRequest<PageLayoutSummary>(
      'PUT',
      `/metadata/objects/${encodeURIComponent(object.apiName)}/layout`,
      { locale, body: layoutBody(rows) },
    );
    setPending(false);
    if (result.ok) {
      onSaved(result.data);
      onStatus({ kind: 'success', text: t('layoutSaved') });
    } else {
      const { error } = result;
      onStatus({
        kind: 'error',
        text:
          error.code === 'NETWORK'
            ? tCommon('networkError')
            : (error.message ?? tCommon('unknownError')),
      });
    }
  }

  return (
    <section className={`${cardClass} flex flex-col gap-2.5 px-5 py-4`}>
      <div>
        <h2 className="m-0 text-base font-bold">
          {t('layoutTitle', { object: localizedLabel(object, locale) })}
        </h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{t('layoutDescription')}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{t('layoutLocked')}</p>
      </div>

      <ol className="m-0 flex list-none flex-col gap-2 p-0" data-testid="layout-rows">
        {rows.map((row, index) => {
          const { field } = row;
          const label = localizedLabel(field, locale);
          const id = `${ids}-${field.id}`;
          return (
            <li
              key={field.id}
              data-testid={`layout-row-${field.apiName}`}
              className={cn(
                'flex flex-wrap items-center gap-2.5 rounded-md border border-[#E5E5E5] px-2.5 py-2',
                row.shown ? 'bg-white' : 'bg-[#F7F7F7]',
              )}
            >
              <Checkbox
                id={id}
                checked={row.shown}
                disabled={isLockedInLayout(field)}
                onCheckedChange={() => onChange(toggleLayoutRow(rows, field.id))}
                aria-label={t('show', { field: label })}
              />
              <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer text-sm">
                {label}{' '}
                <span className="font-mono text-xs text-muted-foreground">{field.apiName}</span>
              </label>
              <span className="text-xs text-muted-foreground">
                {getFieldType(field.type).label[locale === 'en' ? 'en' : 'ja']}
              </span>
              <button
                type="button"
                className={smallButtonClass}
                disabled={index === 0}
                onClick={() => onChange(moveLayoutRow(rows, index, -1))}
                aria-label={t('moveUp', { field: label })}
              >
                ↑
              </button>
              <button
                type="button"
                className={smallButtonClass}
                disabled={index === rows.length - 1}
                onClick={() => onChange(moveLayoutRow(rows, index, 1))}
                aria-label={t('moveDown', { field: label })}
              >
                ↓
              </button>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E5E5E5] pt-3">
        {dirty && <span className="mr-auto text-[13px] text-[#92400E]">{t('unsaved')}</span>}
        <button
          type="button"
          className={buttonClass}
          disabled={!dirty || pending}
          onClick={() => onChange(saved)}
        >
          {t('reset')}
        </button>
        <button
          type="button"
          className={primaryButtonClass}
          disabled={!dirty || pending}
          onClick={save}
        >
          {pending ? tCommon('saving') : tCommon('save')}
        </button>
      </div>
    </section>
  );
}
