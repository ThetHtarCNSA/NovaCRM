'use client';

import type { RecordDetail, UserLookupItem } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { buttonClass, primaryButtonClass } from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { apiRequest } from '@/lib/api-error';
import { recordApiPath } from '@/lib/record-extras';
import { UserPicker } from './user-picker';

type Props = {
  objectApiName: string;
  recordId: string;
  /** The owner as shown on the page (with the inactive mark). */
  currentOwner: string;
  onClose: () => void;
  onChanged: (owner: string) => void;
};

/** 「所有者の変更」: the only place in the UI that changes a record's owner. */
export function ChangeOwnerDialog({
  objectApiName,
  recordId,
  currentOwner,
  onClose,
  onChanged,
}: Props) {
  const t = useTranslations('ChangeOwner');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const [user, setUser] = useState<UserLookupItem | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!user || pending) return;
    setPending(true);
    setError(null);
    const result = await apiRequest<RecordDetail>('PATCH', recordApiPath(objectApiName, recordId), {
      locale,
      body: { ownerId: user.id },
    });
    setPending(false);
    if (result.ok) {
      onChanged(user.name);
      return;
    }
    setError(
      result.error.code === 'NETWORK'
        ? tCommon('networkError')
        : (Object.values(result.error.fieldErrors)[0] ??
            result.error.message ??
            tCommon('unknownError')),
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        closeLabel={tCommon('close')}
        className="sm:max-w-md"
        data-testid="change-owner"
      >
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('current', { name: currentOwner })}</DialogDescription>
        </DialogHeader>
        <UserPicker label={t('newOwner')} value={user} onChange={setUser} disabled={pending} />
        <p className="m-0 text-xs text-[#5C5C5C]">{t('detailsNote')}</p>
        {error && (
          <p
            role="alert"
            className="m-0 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[13px] text-destructive"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <button type="button" className={buttonClass} onClick={onClose} disabled={pending}>
            {tCommon('cancel')}
          </button>
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => void save()}
            disabled={!user || pending}
          >
            {pending ? tCommon('saving') : tCommon('save')}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
