'use client';

import type { RecordDetail } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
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

type Props = {
  objectApiName: string;
  /** The record to delete; null = closed. */
  record: Pick<RecordDetail, 'id' | 'name'> | null;
  onOpenChange: (open: boolean) => void;
  onDeleted: (name: string) => void;
};

const dangerButtonClass =
  'inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border border-[#BA0517] bg-[#BA0517] px-4 text-[13px] font-semibold text-white hover:bg-[#8E030F] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

/** Confirms and deletes one record (DELETE /records/:object/:id). */
export function DeleteRecordDialog({ objectApiName, record, onOpenChange, onDeleted }: Props) {
  const t = useTranslations('RecordList');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close(open: boolean) {
    if (!open) setError(null);
    onOpenChange(open);
  }

  async function onDelete() {
    if (!record || pending) return;
    setPending(true);
    setError(null);
    const result = await apiRequest<null>(
      'DELETE',
      `/records/${encodeURIComponent(objectApiName)}/${encodeURIComponent(record.id)}`,
      { locale },
    );
    setPending(false);
    if (result.ok) {
      onDeleted(record.name);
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
          <button type="button" className={dangerButtonClass} onClick={onDelete} disabled={pending}>
            {pending ? t('deleting') : t('delete')}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
