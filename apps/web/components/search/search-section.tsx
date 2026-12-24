'use client';

import type { RecordObjectDescribe, SearchResponse, SearchSection } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ObjectIcon } from '@/components/records/object-icon';
import { RecordCell } from '@/components/records/record-cell';
import { buttonClass, cardClass, tableClass } from '@/components/setup/styles';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel, localizedPlural } from '@/lib/labels';

type Props = {
  query: string;
  section: SearchSection;
  describe: RecordObjectDescribe;
};

/** The hits of one object: the list view's columns, and 「さらに表示」 for the next ones. */
export function SearchResultSection({ query, section, describe }: Props) {
  const t = useTranslations('Search');
  const locale = useLocale();
  const headingId = useId();
  const [hits, setHits] = useState(section.hits);
  const [cursor, setCursor] = useState(section.nextCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const columns = describe.listColumns.flatMap((name) => {
    const field = describe.fields.find((f) => f.apiName === name);
    return field ? [field] : [];
  });

  async function loadMore() {
    if (!cursor) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ q: query, object: describe.apiName, cursor, locale });
    const result = await apiRequest<SearchResponse>('GET', `/search?${params}`, { locale });
    setLoading(false);
    if (!result.ok) {
      setError(result.error.message ?? t('error'));
      return;
    }
    const next = result.data.sections[0];
    // A record changed meanwhile can come up again: show it once.
    setHits((shown) => {
      const ids = new Set(shown.map((h) => h.record.id));
      return [...shown, ...(next?.hits ?? []).filter((h) => !ids.has(h.record.id))];
    });
    setCursor(next?.nextCursor ?? null);
  }

  return (
    <section
      className={`${cardClass} flex flex-col gap-3 px-5 py-4`}
      aria-labelledby={headingId}
      data-testid={`search-section-${describe.apiName}`}
    >
      <div className="flex items-center gap-3">
        <ObjectIcon describe={describe} />
        <h2 id={headingId} className="m-0 text-base font-bold">
          {t('sectionTitle', {
            label: localizedPlural(describe, locale),
            count: `${hits.length}${cursor ? '+' : ''}`,
          })}
        </h2>
      </div>
      <div className="relative overflow-x-auto">
        <table className={`${tableClass} min-w-[560px]`}>
          <thead>
            <tr>
              {columns.map((field) => (
                <th key={field.apiName} scope="col">
                  {localizedLabel(field, locale)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hits.map(({ record, match }) => (
              <tr key={record.id} data-testid="search-row">
                {columns.map((field) => {
                  const cell = (
                    <RecordCell objectApiName={describe.apiName} record={record} field={field} />
                  );
                  return field.isNameField ? (
                    <th key={field.apiName} scope="row" className="font-semibold">
                      {cell}
                      {/* Why it was found, when no column shows it. */}
                      {match && !describe.listColumns.includes(match.fieldApiName) && (
                        <div className="text-xs font-normal text-[#5C5C5C]">
                          {t('match', {
                            field: localizedLabel(match, locale),
                            value: match.display,
                          })}
                        </div>
                      )}
                    </th>
                  ) : (
                    <td key={field.apiName}>{cell}</td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && (
        <p role="alert" className="m-0 text-[13px] text-destructive">
          {error}
        </p>
      )}
      {cursor && (
        <button
          type="button"
          className={`${buttonClass} self-center`}
          disabled={loading}
          onClick={() => void loadMore()}
        >
          {loading ? t('loading') : t('more')}
        </button>
      )}
    </section>
  );
}
