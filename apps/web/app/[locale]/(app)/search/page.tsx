import { SEARCH_LIMITS } from '@novacrm/shared';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { SearchResultSection } from '@/components/search/search-section';
import { cardClass } from '@/components/setup/styles';
import { loadSearch } from '@/lib/load-records';

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Search' });
  return { title: `${t('pageTitle')} | NovaCRM` };
}

/** Results of the header search (/search?q=…): a section per object with hits. */
export default async function SearchPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('Search');
  const { q } = await searchParams;
  const query = ((Array.isArray(q) ? q[0] : q) ?? '').trim().slice(0, SEARCH_LIMITS.queryMaxLength);
  const result = query ? await loadSearch(query, locale) : null;

  let message: string | null = null;
  if (!query) message = t('enterQuery');
  else if (result === 'too_broad') message = t('tooBroad');
  else if (result?.length === 0) message = t('noResultsFor', { query });

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-4 p-5">
      <h1 className="m-0 text-xl font-bold break-words">
        {query ? t('resultsFor', { query }) : t('pageTitle')}
      </h1>
      {message && (
        <p
          role="status"
          className={`${cardClass} m-0 px-5 py-4 text-sm`}
          data-testid="search-message"
        >
          {message}
        </p>
      )}
      {Array.isArray(result) &&
        result.map(({ section, describe }) => (
          <SearchResultSection
            // A new search starts again from its first hits.
            key={`${query}|${describe.apiName}`}
            query={query}
            section={section}
            describe={describe}
          />
        ))}
    </div>
  );
}
