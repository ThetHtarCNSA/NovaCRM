'use client';

import type { RecordObjectDescribe } from '@novacrm/shared';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import { buttonClass } from '@/components/setup/styles';
import { useRouter } from '@/i18n/navigation';
import { RecordFormDialog } from './form/record-form-dialog';

type Props = { describe: RecordObjectDescribe; recordId: string };

/** Buttons of the record page header: 編集 (with the object's edit permission). */
export function RecordPageActions({ describe, recordId }: Props) {
  const t = useTranslations('RecordPage');
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);

  if (!describe.permissions.edit) return null;
  return (
    <>
      <div className="flex items-center gap-3">
        <StatusMessage status={status} />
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
      </div>
      {editing && (
        <RecordFormDialog
          describe={describe}
          recordId={recordId}
          onClose={() => setEditing(false)}
          onSaved={(record) => {
            setEditing(false);
            setStatus({ kind: 'success', text: t('saved', { name: record.name }) });
            router.refresh();
          }}
        />
      )}
    </>
  );
}
