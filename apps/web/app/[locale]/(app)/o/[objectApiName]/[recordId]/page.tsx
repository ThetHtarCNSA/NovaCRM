import { ACTIVITY_WHO_OBJECTS, type RecordDescribeField, userRefDisplay } from '@novacrm/shared';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ActivityPanel } from '@/components/activities/activity-panel';
import { FieldValue } from '@/components/records/detail/field-value';
import { HistorySection } from '@/components/records/detail/history-section';
import { NotesAttachmentsSection } from '@/components/records/detail/notes-attachments-section';
import { RelatedListCard } from '@/components/records/detail/related-list-card';
import { StagePath } from '@/components/records/detail/stage-path';
import { HelpTip } from '@/components/records/help-tip';
import { ObjectIcon } from '@/components/records/object-icon';
import { RecordPageActions } from '@/components/records/record-page-actions';
import { RecordViewed } from '@/components/search/record-viewed';
import { cardClass } from '@/components/setup/styles';
import { Link } from '@/i18n/navigation';
import { localizedLabel, localizedPlural } from '@/lib/labels';
import {
  loadActivities,
  loadAttachments,
  loadDescribe,
  loadHistory,
  loadNotes,
  loadRecord,
  loadRelatedLists,
} from '@/lib/load-records';
import {
  canChangeStage,
  highlightFields,
  isCustomField,
  layoutFields,
  stagePathField,
  storedStage,
} from '@/lib/record-detail';
import { formatDateTime, NO_FILES, NO_NOTES, recordApiPath } from '@/lib/record-extras';
import { objectListPath } from '@/lib/record-list';

type Props = {
  params: Promise<{ locale: string; objectApiName: string; recordId: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, objectApiName, recordId } = await params;
  const record = await loadRecord(objectApiName, recordId, locale);
  return { title: `${record.name} | NovaCRM` };
}

/**
 * Record page (prototype "Record detail"): header with 編集 / 削除, highlights
 * panel, Opportunity stage path, the page layout's fields, the 作成者 /
 * 最終更新者 footer, related lists, メモ & 添付ファイル and 項目履歴 (the last two only
 * while the object's setting is on). Objects with Allow Activities have the
 * activity panel on the right (below on narrow screens); the notes are then
 * in its メモ tab.
 */
export default async function RecordPage({ params }: Props) {
  const { locale, objectApiName, recordId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('RecordPage');
  const [describe, record] = await Promise.all([
    loadDescribe(objectApiName, locale),
    loadRecord(objectApiName, recordId, locale),
  ]);
  const [relatedLists, notes, attachments, history, upcoming, past] = await Promise.all([
    loadRelatedLists(describe.apiName, record.id, locale),
    describe.notesAndAttachments ? loadNotes(describe.apiName, record.id, locale) : null,
    describe.notesAndAttachments ? loadAttachments(describe.apiName, record.id, locale) : null,
    describe.trackFieldHistory ? loadHistory(describe.apiName, record.id, locale) : null,
    describe.allowActivities
      ? loadActivities(describe.apiName, record.id, 'upcoming', locale)
      : null,
    describe.allowActivities ? loadActivities(describe.apiName, record.id, 'past', locale) : null,
  ]);
  const hasActivities = upcoming !== null && past !== null;
  const notesPath = recordApiPath(describe.apiName, record.id);
  const parent = { objectApiName: describe.apiName, id: record.id, name: record.name };
  const highlights = highlightFields(describe);
  const fields = layoutFields(describe);
  const stageField = stagePathField(describe);
  const at = (iso: string) => formatDateTime(iso, locale);

  // 作成者 / 最終更新者 with the time (Asia/Tokyo); only what field-level security shows.
  const footer = (
    [
      ['createdBy', record.createdBy, record.createdAt],
      ['updatedBy', record.updatedBy, record.updatedAt],
    ] as const
  ).flatMap(([key, user, time]) => {
    const parts = [user && userRefDisplay(user, locale), time && at(time)].filter(Boolean);
    return parts.length > 0 ? [{ key, label: t(key), text: parts.join(t('userAtSeparator')) }] : [];
  });

  const label = (field: RecordDescribeField) => (
    <>
      {localizedLabel(field, locale)}
      {isCustomField(field) && (
        <span className="ml-1 text-[11px] text-[#706E6B]" data-testid="custom-tag">
          {t('customTag')}
        </span>
      )}
    </>
  );

  return (
    <div
      className={`mx-auto flex w-full flex-col gap-4 p-5 ${hasActivities ? 'max-w-[1400px]' : 'max-w-[1100px]'}`}
    >
      <RecordViewed objectApiName={describe.apiName} recordId={record.id} />
      <Link
        href={objectListPath(describe.apiName)}
        className="text-sm text-primary hover:underline"
      >
        ← {t('backToList', { plural: localizedPlural(describe, locale) })}
      </Link>

      <section className={`${cardClass} flex flex-col gap-4 px-5 py-4`}>
        <div className="flex flex-wrap items-center gap-3">
          <ObjectIcon describe={describe} />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-[#5C5C5C]">{localizedLabel(describe, locale)}</div>
            <h1 className="m-0 break-words text-xl font-bold" data-testid="record-name">
              {record.name}
            </h1>
          </div>
          <RecordPageActions
            describe={describe}
            record={{
              id: record.id,
              name: record.name,
              owner: record.owner && userRefDisplay(record.owner, locale),
            }}
          />
        </div>
        {highlights.length > 0 && (
          <dl
            className="m-0 grid gap-x-6 gap-y-2 border-t border-[#E5E5E5] pt-3 sm:grid-cols-2 lg:grid-cols-4"
            aria-label={t('highlights')}
            data-testid="highlights"
          >
            {highlights.map((field) => (
              <div key={field.apiName} className="min-w-0">
                <dt className="text-xs text-[#5C5C5C]">{localizedLabel(field, locale)}</dt>
                <dd className="m-0 line-clamp-3 min-h-5 text-sm">
                  <FieldValue objectApiName={describe.apiName} record={record} field={field} />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {stageField && (
        <StagePath
          objectApiName={describe.apiName}
          recordId={record.id}
          field={stageField}
          stored={storedStage(record)}
          editable={canChangeStage(describe, stageField)}
        />
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <section className={`${cardClass} px-5 py-4`} aria-labelledby="record-details-heading">
            <h2 id="record-details-heading" className="m-0 mb-3 text-base font-bold">
              {t('details')}
            </h2>
            <dl className="m-0 grid gap-x-8 gap-y-3 sm:grid-cols-2" data-testid="record-details">
              {fields.map((field) => (
                <div
                  key={field.apiName}
                  className="min-w-0 border-b border-[#E5E5E5] pb-2"
                  data-field={field.apiName}
                >
                  <dt className="flex items-center gap-1 text-xs text-[#5C5C5C]">
                    <span>{label(field)}</span>
                    {field.helpText && (
                      <HelpTip id={`help-${field.apiName}`} text={field.helpText} />
                    )}
                  </dt>
                  <dd className="m-0 min-h-5 text-sm">
                    <FieldValue objectApiName={describe.apiName} record={record} field={field} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {footer.length > 0 && (
            <dl
              className="m-0 flex flex-wrap gap-x-10 gap-y-2 px-5 text-[13px]"
              data-testid="record-footer"
            >
              {footer.map((row) => (
                <div key={row.key} className="flex flex-wrap gap-x-2">
                  <dt className="text-[#5C5C5C]">{row.label}</dt>
                  <dd className="m-0">{row.text}</dd>
                </div>
              ))}
            </dl>
          )}

          {relatedLists.map(({ list, describe: child }) => (
            <RelatedListCard
              key={`${list.objectApiName}.${list.fieldApiName}`}
              parent={parent}
              list={list}
              describe={child}
            />
          ))}

          {notes && attachments && (
            <NotesAttachmentsSection
              key={record.id}
              path={notesPath}
              canEdit={describe.permissions.edit}
              initialNotes={hasActivities ? NO_NOTES : notes}
              initialFiles={attachments}
              part={hasActivities ? 'files' : 'both'}
            />
          )}

          {history && (
            <HistorySection
              // Starts again from the newest rows when something was changed.
              key={`${record.id}|${history.entries[0]?.id ?? ''}|${history.totalCount}`}
              objectApiName={describe.apiName}
              recordId={record.id}
              initial={history}
            />
          )}
        </div>
        {hasActivities && (
          <ActivityPanel
            key={record.id}
            record={{
              id: record.id,
              name: record.name,
              objectApiName: describe.apiName,
              isPerson:
                !describe.isCustom &&
                (ACTIVITY_WHO_OBJECTS as readonly string[]).includes(describe.apiName),
            }}
            initialUpcoming={upcoming}
            initialPast={past}
            notes={
              notes && (
                <NotesAttachmentsSection
                  path={notesPath}
                  canEdit={describe.permissions.edit}
                  initialNotes={notes}
                  initialFiles={NO_FILES}
                  part="notes"
                />
              )
            }
          />
        )}
      </div>
    </div>
  );
}
