import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ObjectIcon } from '@/components/records/object-icon';
import { RecordPageActions } from '@/components/records/record-page-actions';
import { cardClass } from '@/components/setup/styles';
import { Link } from '@/i18n/navigation';
import { localizedLabel, localizedPlural } from '@/lib/labels';
import { loadDescribe, loadRecord } from '@/lib/load-records';
import { listCell, objectListPath } from '@/lib/record-list';

type Props = {
  params: Promise<{ locale: string; objectApiName: string; recordId: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, objectApiName, recordId } = await params;
  const record = await loadRecord(objectApiName, recordId, locale);
  return { title: `${record.name} | NovaCRM` };
}

/**
 * Record page (minimal until Milestone 4-E adds highlights, related lists and
 * history): the fields on the page layout and who created / changed it.
 */
export default async function RecordPage({ params }: Props) {
  const { locale, objectApiName, recordId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('RecordPage');
  const [describe, record] = await Promise.all([
    loadDescribe(objectApiName, locale),
    loadRecord(objectApiName, recordId, locale),
  ]);
  const fields = describe.fields.filter((f) => f.layoutOrder !== null);
  const at = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'ja-JP', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Tokyo',
    }).format(new Date(iso));

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-4 p-5">
      <Link
        href={objectListPath(describe.apiName)}
        className="text-sm text-primary hover:underline"
      >
        ← {t('backToList', { plural: localizedPlural(describe, locale) })}
      </Link>

      <section className={`${cardClass} flex flex-wrap items-center gap-3 px-5 py-4`}>
        <ObjectIcon describe={describe} />
        <div className="flex-1">
          <div className="text-xs text-[#5C5C5C]">{localizedLabel(describe, locale)}</div>
          <h1 className="m-0 text-xl font-bold" data-testid="record-name">
            {record.name}
          </h1>
        </div>
        <RecordPageActions describe={describe} recordId={record.id} />
      </section>

      <section className={`${cardClass} px-5 py-4`}>
        <h2 className="m-0 mb-3 text-base font-bold">{t('details')}</h2>
        <dl className="m-0 grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {fields.map((field) => {
            const cell = field.isNameField
              ? { kind: 'text' as const, text: record.name }
              : listCell(describe.apiName, record, field);
            return (
              <div key={field.apiName} className="border-b border-[#E5E5E5] pb-2">
                <dt className="text-xs text-[#5C5C5C]">{localizedLabel(field, locale)}</dt>
                <dd className="m-0 min-h-5 whitespace-pre-wrap break-words text-sm">
                  {cell.kind === 'record' ? (
                    <Link href={cell.href} className="text-primary hover:underline">
                      {cell.text}
                    </Link>
                  ) : cell.kind === 'external' ? (
                    <a
                      href={cell.href}
                      className="text-primary hover:underline"
                      {...(field.type === 'url'
                        ? { target: '_blank', rel: 'noopener noreferrer' }
                        : {})}
                    >
                      {cell.text}
                    </a>
                  ) : cell.kind === 'text' ? (
                    cell.text
                  ) : null}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>

      <section className={`${cardClass} px-5 py-4`}>
        <h2 className="m-0 mb-3 text-base font-bold">{t('system')}</h2>
        <dl className="m-0 grid gap-x-8 gap-y-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[#5C5C5C]">{t('owner')}</dt>
            <dd className="m-0">{record.owner.name}</dd>
          </div>
          <div>
            <dt className="text-xs text-[#5C5C5C]">{t('createdBy')}</dt>
            <dd className="m-0">
              {t('userAt', { name: record.createdBy.name, at: at(record.createdAt) })}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#5C5C5C]">{t('updatedBy')}</dt>
            <dd className="m-0">
              {t('userAt', { name: record.updatedBy.name, at: at(record.updatedAt) })}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
