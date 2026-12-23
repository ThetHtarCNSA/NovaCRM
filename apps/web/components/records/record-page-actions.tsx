'use client';

import type { RecordObjectDescribe } from '@novacrm/shared';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import { buttonClass } from '@/components/setup/styles';
import { useRouter } from '@/i18n/navigation';
import { setFlashMessage } from '@/lib/flash-message';
import { objectListPath } from '@/lib/record-list';
import { DeleteRecordDialog } from './delete-record-dialog';
import { RecordFormDialog } from './form/record-form-dialog';

type Props = { describe: RecordObjectDescribe; record: { id: string; name: string } };

/**
 * Buttons of the record page header: 編集 / 削除, each only with the object's
 * edit / delete permission (the API enforces both too). After a delete the
 * user goes back to the list, which shows 「〇〇を削除しました」.
 */
export function RecordPageActions({ describe, record }: Props) {
  const t = useTranslations('RecordPage');
  const tList = useTranslations('RecordList');
  const router = useRouter();
  const [editing, setEditing] = useState(false);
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
      <DeleteRecordDialog
        objectApiName={describe.apiName}
        record={deleting ? record : null}
        onOpenChange={(open) => !open && setDeleting(false)}
        onDeleted={(name) => {
          setFlashMessage(tList('deleted', { name }));
          router.replace(objectListPath(describe.apiName));
        }}
      />
    </>
  );
}
