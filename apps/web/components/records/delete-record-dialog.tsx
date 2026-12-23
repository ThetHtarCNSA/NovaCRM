'use client';

import type { RecordDeletePreview, RecordDeleteResult, RecordDetail } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { buttonClass } from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { apiRequest } from '@/lib/api-error';
import { deletedMessageParams, deletePreviewLines, recordDeletePaths } from '@/lib/record-delete';

type Props = {
  objectApiName: string;
  /** The record to delete; null = closed. */
  record: Pick<RecordDetail, 'id' | 'name'> | null;
  onOpenChange: (open: boolean) => void;
  /** `message`: what was deleted (the record, and its details when there were some). */
  onDeleted: (message: string) => void;
};

type PreviewState =
  { status: 'loading' } | { status: 'ready'; preview: RecordDeletePreview } | { status: 'failed' };

const dangerButtonClass =
  'inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border border-[#BA0517] bg-[#BA0517] px-4 text-[13px] font-semibold text-white hover:bg-[#8E030F] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

/**
 * Confirms and deletes one record (DELETE /records/:object/:id). On open it
 * asks the API what the delete would do (delete-preview): details deleted
 * with the record (master-detail), lookups cleared, and lookups that forbid
 * the delete (then 削除 is disabled). The API checks again on delete (409).
 */
export function DeleteRecordDialog({ objectApiName, record, onOpenChange, onDeleted }: Props) {
  const t = useTranslations('RecordList');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The preview of the record it was asked for (a stale one counts as loading). */
  const [loaded, setLoaded] = useState<{ id: string; state: PreviewState } | null>(null);
  const recordId = record?.id ?? null;
  const preview: PreviewState =
    recordId !== null && loaded?.id === recordId ? loaded.state : { status: 'loading' };

  useEffect(() => {
    if (!recordId) return;
    let cancelled = false;
    void apiRequest<RecordDeletePreview>(
      'GET',
      recordDeletePaths(objectApiName, recordId).preview,
      { locale },
    ).then((result) => {
      if (cancelled) return;
      // Without a preview the delete still works; the API refuses it if it must.
      setLoaded({
        id: recordId,
        state: result.ok ? { status: 'ready', preview: result.data } : { status: 'failed' },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [objectApiName, recordId, locale]);

  const lines = preview.status === 'ready' ? deletePreviewLines(preview.preview, locale) : null;
  const blocked = lines?.blocking != null;

  function close(open: boolean) {
    if (!open) setError(null);
    onOpenChange(open);
  }

  async function onDelete() {
    if (!record || pending) return;
    setPending(true);
    setError(null);
    const result = await apiRequest<RecordDeleteResult>(
      'DELETE',
      recordDeletePaths(objectApiName, record.id).delete,
      { locale },
    );
    setPending(false);
    if (result.ok) {
      const { name, details } = deletedMessageParams(result.data, locale);
      onDeleted(details ? t('deletedWithDetails', { name, details }) : t('deleted', { name }));
      return;
    }
    setError(
      result.error.code === 'NETWORK'
        ? tCommon('networkError')
        : (result.error.message ?? tCommon('unknownError')),
    );
  }

  return (
    <Dialog open={record !== null} onOpenChange={close}>
      <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('deleteTitle')}</DialogTitle>
          <DialogDescription>{t('deleteConfirm', { name: record?.name ?? '' })}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 text-[13px]" data-testid="delete-preview">
          {preview.status === 'loading' && (
            <p className="m-0 text-muted-foreground">{t('deletePreviewLoading')}</p>
          )}
          {lines?.blocking && (
            <p
              role="alert"
              className="m-0 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-destructive"
            >
              {t('deleteBlocked', { items: lines.blocking })}
            </p>
          )}
          {!blocked && lines?.cascade && (
            <p className="m-0 rounded-md bg-[#FFFBEB] px-3 py-2 text-[#92400E]">
              {t('deleteCascade', { items: lines.cascade })}
            </p>
          )}
          {!blocked && lines?.cleared && (
            <p className="m-0 text-[#3E3E3C]">{t('deleteCleared', { items: lines.cleared })}</p>
          )}
        </div>
        {error && (
          <p
            role="alert"
            className="m-0 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[13px] text-destructive"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <button type="button" className={buttonClass} onClick={() => close(false)}>
            {tCommon('cancel')}
          </button>
          <button
            type="button"
            className={dangerButtonClass}
            onClick={onDelete}
            disabled={pending || blocked || preview.status === 'loading'}
          >
            {pending ? t('deleting') : t('delete')}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
