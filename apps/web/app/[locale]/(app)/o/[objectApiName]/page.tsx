import { RECORD_LIST_LIMITS } from '@novacrm/shared';
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { RecordListView } from '@/components/records/record-list-view';
import { localizedPlural } from '@/lib/labels';
import { loadDescribe, loadRecordList } from '@/lib/load-records';
import { apiListQuery, type ListState, parseListState } from '@/lib/record-list';

type Props = {
  params: Promise<{ locale: string; objectApiName: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, objectApiName } = await params;
  const describe = await loadDescribe(objectApiName, locale);
  return { title: `${localizedPlural(describe, locale)} | NovaCRM` };
}

/**
 * List view of any object, standard or custom (/o/Account, /o/Invoice__c):
 * columns, permissions and labels all come from GET /records/:object/describe.
 * Search, sort and the page are in the URL (see lib/record-list.ts).
 */
export default async function ObjectListPage({ params, searchParams }: Props) {
  const { locale, objectApiName } = await params;
  setRequestLocale(locale);
  const describe = await loadDescribe(objectApiName, locale);

  let state = parseListState(await searchParams);
  if (state.sort && !describe.fields.some((f) => f.apiName === state.sort && f.sortable)) {
    state = { ...state, sort: null, dir: 'desc', cursors: [], skip: 0 };
  }
  const limit = RECORD_LIST_LIMITS.defaultLimit;
  let page = await loadRecordList(describe.apiName, apiListQuery(state, locale, limit), locale);
  let reset = false;
  if (!page) {
    // Outdated cursor or a sort the API refuses: show the first page instead.
    const fallback: ListState = { q: state.q, sort: null, dir: 'desc', cursors: [], skip: 0 };
    page = await loadRecordList(describe.apiName, apiListQuery(fallback, locale, limit), locale);
    state = fallback;
    reset = true;
  }
  if (!page) throw new Error(`GET /records/${describe.apiName} failed`);

  return (
    <RecordListView
      // A new search (or Back to another one) starts with a fresh search box.
      key={`${describe.apiName}|${state.q}`}
      describe={describe}
      state={state}
      page={page}
      reset={reset}
    />
  );
}
