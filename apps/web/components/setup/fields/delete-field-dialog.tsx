'use client';

import type {
  FieldDetail,
  FieldListViewUsage,
  FieldReference,
  FieldReportUsage,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { apiRequest } from '@/lib/api-error';
import { fieldReferencesOf } from '@/lib/field-form';
import { localizedLabel } from '@/lib/labels';
import { buttonClass } from '../styles';

type Props = {
  objectApiName: string;
  field: FieldDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
};

const dangerButtonClass =
  'inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border border-[#BA0517] bg-[#BA0517] px-4 text-[13px] font-semibold text-white hover:bg-[#8E030F] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

/**
 * Delete custom field. A 409 FIELD_IN_USE lists the formula and roll-up
 * summary fields that still use it (they must be changed or deleted first).
 * List views and reports do not block it: they are listed before, with what changes.
 */
export function DeleteFieldDialog({ objectApiName, field, open, onOpenChange, onDeleted }: Props) {
  const t = useTranslations('FieldDetail');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const label = localizedLabel(field, locale);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [references, setReferences] = useState<FieldReference[]>([]);

  const path = `/metadata/objects/${encodeURIComponent(objectApiName)}/fields/${encodeURIComponent(field.apiName)}`;
  /** null while loading; 'failed' = could not be checked (the delete stays possible). */
  const [listViews, setListViews] = useState<FieldListViewUsage[] | 'failed' | null>(null);
  const [reports, setReports] = useState<FieldReportUsage[] | 'failed' | null>(null);
  useEffect(() => {
    if (!open) return;
    let stale = false;
    void apiRequest<FieldListViewUsage[]>('GET', `${path}/list-views`, { locale }).then(
      (result) => {
        if (!stale) setListViews(result.ok ? result.data : 'failed');
      },
    );
    void apiRequest<FieldReportUsage[]>('GET', `${path}/reports?locale=${locale}`, {
      locale,
    }).then((result) => {
      if (!stale) setReports(result.ok ? result.data : 'failed');
    });
    return () => {
      stale = true;
    };
  }, [open, path, locale]);

  function reset(next: boolean) {
    if (!next) {
      setError(null);
      setReferences([]);
      setListViews(null);
      setReports(null);
    }
    onOpenChange(next);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await apiRequest<null>('DELETE', path, { locale });
    setPending(false);
    if (result.ok) {
      onDeleted();
      return;
    }
    const { error: failure } = result;
    setError(
      failure.code === 'NETWORK'
        ? tCommon('networkError')
        : (failure.message ?? tCommon('unknownError')),
    );
    setReferences(failure.code === 'FIELD_IN_USE' ? fieldReferencesOf(failure.details) : []);
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
        <form onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t('deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t('deleteWarning', { label, apiName: field.apiName })}
            </DialogDescription>
          </DialogHeader>
          {(listViews === null || reports === null) && (
            <p className="m-0 text-[13px] text-muted-foreground">{t('listViewsChecking')}</p>
          )}
          {(listViews === 'failed' || reports === 'failed') && (
            <p className="m-0 text-[13px] text-[#92400E]">{t('listViewsUnknown')}</p>
          )}
          {Array.isArray(listViews) && listViews.length > 0 && (
            <div
              data-testid="delete-field-list-views"
              className="rounded-md border border-[#FCD34D] bg-[#FFFBEB] px-3 py-2 text-[13px] text-[#92400E]"
            >
              <p className="m-0 font-semibold">{t('listViewsWarning')}</p>
              <ul className="m-0 mt-1 max-h-40 list-disc overflow-y-auto pl-5">
                {listViews.map((v) => (
                  <li key={v.id}>
                    {v.shared
                      ? t('listViewShared', { name: v.name })
                      : t('listViewOwned', { name: v.name, owner: v.ownerName })}
                    {' — '}
                    {t(v.inFilter ? 'listViewInFilter' : 'listViewInColumn')}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {Array.isArray(reports) && reports.length > 0 && (
            <div
              data-testid="delete-field-reports"
              className="rounded-md border border-[#FCD34D] bg-[#FFFBEB] px-3 py-2 text-[13px] text-[#92400E]"
            >
              <p className="m-0 font-semibold">{t('reportsWarning')}</p>
              <ul className="m-0 mt-1 max-h-40 list-disc overflow-y-auto pl-5">
                {reports.map((r) => (
                  <li key={r.id}>
                    {r.folder === 'public' || r.ownerName === null
                      ? t('reportPublic', { name: r.name })
                      : t('listViewOwned', { name: r.name, owner: r.ownerName })}
                    {' — '}
                    {t(r.breaks ? 'reportBreaks' : 'reportLosesColumn')}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {error && (
            <div
              role="alert"
              data-testid="delete-field-error"
              className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[13px] text-destructive"
            >
              <p className="m-0">{error}</p>
              {references.length > 0 && (
                <>
                  <p className="m-0 mt-1.5">{t('referencedBy')}</p>
                  <ul className="m-0 mt-1 list-disc pl-5">
                    {references.map((r) => (
                      <li key={`${r.objectApiName}.${r.fieldApiName}`}>
                        {t('referenceItem', {
                          object: locale === 'en' ? r.objectLabelEn : r.objectLabelJa,
                          field: locale === 'en' ? r.fieldLabelEn : r.fieldLabelJa,
                          reason: t(`reasons.${r.reason}`),
                        })}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          <DialogFooter>
            <button type="button" className={buttonClass} onClick={() => reset(false)}>
              {tCommon('cancel')}
            </button>
            <button
              type="submit"
              className={dangerButtonClass}
              disabled={pending || listViews === null || reports === null}
            >
              {pending ? t('deleting') : t('delete')}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
