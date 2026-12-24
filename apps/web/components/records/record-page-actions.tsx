'use client';

import type { RecordObjectDescribe } from '@novacrm/shared';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import { buttonClass } from '@/components/setup/styles';
import { useRouter } from '@/i18n/navigation';
import { setFlashMessage } from '@/lib/flash-message';
import { canChangeOwner } from '@/lib/record-detail';
import { objectListPath } from '@/lib/record-list';
import { ChangeOwnerDialog } from './change-owner-dialog';
import { DeleteRecordDialog } from './delete-record-dialog';
import { RecordFormDialog } from './form/record-form-dialog';

type Props = {
  describe: RecordObjectDescribe;
  /** `owner`: as shown on the page; null when hidden from the user. */
  record: { id: string; name: string; owner: string | null };
};

/**
 * Buttons of the record page header: 編集 / 所有者の変更 / 削除, each only with
 * the object's edit / delete permission (the API enforces them too). After a delete the
 * user goes back to the list, which shows 「〇〇を削除しました」.
 */
export function RecordPageActions({ describe, record }: Props) {
  const t = useTranslations('RecordPage');
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [changingOwner, setChangingOwner] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const { permissions } = describe;

  if (!permissions.edit && !permissions.delete) return null;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <StatusMessage status={status} />
        {permissions.edit && (
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setStatus(null);
              setEditing(true);
            }}
          >
            {t('edit')}
          </button>
        )}
        {canChangeOwner(describe) && (
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setStatus(null);
              setChangingOwner(true);
            }}
          >
            {t('changeOwner')}
          </button>
        )}
        {permissions.delete && (
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setStatus(null);
              setDeleting(true);
            }}
          >
            {t('delete')}
          </button>
        )}
      </div>
      {editing && (
        <RecordFormDialog
          describe={describe}
          recordId={record.id}
          onClose={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false);
            setStatus({ kind: 'success', text: t('saved', { name: saved.name }) });
            router.refresh();
          }}
        />
      )}
      {changingOwner && (
        <ChangeOwnerDialog
          objectApiName={describe.apiName}
          recordId={record.id}
          currentOwner={record.owner ?? ''}
          onClose={() => setChangingOwner(false)}
          onChanged={(name) => {
            setChangingOwner(false);
            setStatus({ kind: 'success', text: t('ownerChanged', { name }) });
            router.refresh();
          }}
        />
      )}
      <DeleteRecordDialog
        objectApiName={describe.apiName}
        record={deleting ? record : null}
        onOpenChange={(open) => !open && setDeleting(false)}
        onDeleted={(message) => {
          setFlashMessage(message);
          router.replace(objectListPath(describe.apiName));
        }}
      />
    </>
  );
}
