'use client';

import type { RecordObjectDescribe, RelatedList } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import { buttonClass, cardClass, smallButtonClass, tableClass } from '@/components/setup/styles';
import { Link, useRouter } from '@/i18n/navigation';
import { localizedLabel } from '@/lib/labels';
import { canCreateRelated } from '@/lib/record-detail';
import { relatedListPath } from '@/lib/record-list';
import { DeleteRecordDialog } from '../delete-record-dialog';
import { RecordFormDialog } from '../form/record-form-dialog';
import { RecordCell } from '../record-cell';

type Props = {
  parent: { objectApiName: string; id: string; name: string };
  list: RelatedList;
  /** Describe of the child object. */
  describe: RecordObjectDescribe;
};

/**
 * One related list of the record page: title with the count, the newest rows,
 * 「すべて表示」 and 「+ 新規」 (the parent is already filled in). Every change
 * refreshes the page's data, so the parent's roll-ups follow at once.
 */
export function RelatedListCard({ parent, list, describe }: Props) {
  const t = useTranslations('RelatedList');
  const tList = useTranslations('RecordList');
  const locale = useLocale();
  const router = useRouter();
  const headingId = useId();
  /** The open create (recordId null) / edit form. */
  const [form, setForm] = useState<{ recordId: string | null } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [status, setStatus] = useState<Status | null>(null);

  const { permissions } = describe;
  const columns = list.columns.flatMap((name) => {
    const field = describe.fields.find((f) => f.apiName === name);
    return field ? [field] : [];
  });
  const hasActions = permissions.edit || permissions.delete;

  return (
    <section
      className={`${cardClass} flex flex-col gap-3 px-5 py-4`}
      aria-labelledby={headingId}
      data-testid={`related-${list.objectApiName}-${list.fieldApiName}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={headingId} className="m-0 flex-1 text-base font-bold">
          {t('title', { label: localizedLabel(list, locale), count: list.totalCount })}
        </h2>
        {canCreateRelated(list, describe) && (
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setStatus(null);
              setForm({ recordId: null });
            }}
          >
            {t('new')}
          </button>
        )}
      </div>
      <StatusMessage status={status} testId="related-status" />
      {list.records.length === 0 ? (
        <p className="m-0 text-[13px] text-[#5C5C5C]">{t('empty')}</p>
      ) : (
        <>
          <div className="relative overflow-x-auto">
            <table className={`${tableClass} min-w-[560px]`}>
              <thead>
                <tr>
                  {columns.map((field) => (
                    <th key={field.apiName} scope="col">
                      {localizedLabel(field, locale)}
                    </th>
                  ))}
                  {hasActions && (
                    <th scope="col" className="w-32">
                      <span className="sr-only">{tList('actions')}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {list.records.map((record) => (
                  <tr key={record.id} data-testid="related-row">
                    {columns.map((field) => {
                      const cell = (
                        <RecordCell
                          objectApiName={describe.apiName}
                          record={record}
                          field={field}
                        />
                      );
                      return field.isNameField ? (
                        <th key={field.apiName} scope="row" className="font-semibold">
                          {cell}
                        </th>
                      ) : (
                        <td key={field.apiName} data-field={field.apiName}>
                          {cell}
                        </td>
                      );
                    })}
                    {hasActions && (
                      <td>
                        <div
                          className="flex justify-end gap-1.5"
                          role="group"
                          aria-label={tList('rowActions', { name: record.name })}
                        >
                          {permissions.edit && (
                            <button
                              type="button"
                              className={smallButtonClass}
                              onClick={() => {
                                setStatus(null);
                                setForm({ recordId: record.id });
                              }}
                            >
                              {tList('edit')}
                            </button>
                          )}
                          {permissions.delete && (
                            <button
                              type="button"
                              className={`${smallButtonClass} text-destructive`}
                              onClick={() => {
                                setStatus(null);
                                setDeleting({ id: record.id, name: record.name });
                              }}
                            >
                              {tList('delete')}
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Link
            href={relatedListPath(
              parent.objectApiName,
              parent.id,
              list.objectApiName,
              list.fieldApiName,
            )}
            className="self-center text-[13px] text-primary hover:underline"
          >
            {t('viewAll')}
          </Link>
        </>
      )}

      {form && (
        <RecordFormDialog
          describe={describe}
          recordId={form.recordId}
          parent={
            form.recordId === null
              ? { fieldApiName: list.fieldApiName, id: parent.id, name: parent.name }
              : null
          }
          onClose={() => setForm(null)}
          onCreatedMore={() => router.refresh()}
          onSaved={(record, created) => {
            setForm(null);
            setStatus({
              kind: 'success',
              text: created
                ? t('created', { name: record.name })
                : tList('saved', { name: record.name }),
            });
            router.refresh();
          }}
        />
      )}
      <DeleteRecordDialog
        objectApiName={describe.apiName}
        record={deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        onDeleted={(message) => {
          setDeleting(null);
          setStatus({ kind: 'success', text: message });
          router.refresh();
        }}
      />
    </section>
  );
}
