import { RECORD_LIST_LIMITS } from '@novacrm/shared';
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { RecordListView } from '@/components/records/record-list-view';
import { loadDescribe, loadRecord, loadRelatedListPage } from '@/lib/load-records';
import { apiListQuery, type ListState, parseListState } from '@/lib/record-list';

type Props = {
  params: Promise<{
    locale: string;
    objectApiName: string;
    recordId: string;
    childObject: string;
    childField: string;
  }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, objectApiName, recordId } = await params;
  const record = await loadRecord(objectApiName, recordId, locale);
  return { title: `${record.name} | NovaCRM` };
}

/**
 * 「すべて表示」 of a related list: the list view (search, sort, paging in the
 * URL) with only the child records of one record.
 */
export default async function RelatedListPage({ params, searchParams }: Props) {
  const { locale, objectApiName, recordId, childObject, childField } = await params;
  setRequestLocale(locale);
  // The parent first: 404 when it (or the related list) may not be seen.
  const record = await loadRecord(objectApiName, recordId, locale);
  const parent = { objectApiName: record.objectApiName, id: record.id, name: record.name };
  const child = { objectApiName: childObject, fieldApiName: childField };
  const load = (state: ListState) =>
    loadRelatedListPage(
      parent,
      child,
      apiListQuery(state, locale, RECORD_LIST_LIMITS.defaultLimit),
      locale,
    );

  // A related list has no list views.
  let state: ListState = {
    ...parseListState(await searchParams),
    view: null,
    display: 'table',
  };
  let page = await load(state);
  let reset = false;
  if (!page) {
    // Outdated cursor or a sort the API refuses: show the first page instead.
    state = { ...state, sort: null, dir: 'desc', cursors: [], skip: 0 };
    page = await load(state);
    reset = true;
  }
  if (!page) throw new Error(`related list ${childObject}.${childField} failed`);
  const describe = await loadDescribe(page.relatedList.objectApiName, locale);

  return (
    <RecordListView
      key={`${parent.id}|${page.relatedList.fieldApiName}|${state.q}`}
      describe={describe}
      state={state}
      page={page}
      notice={reset ? 'invalidState' : null}
      related={{ info: page.relatedList, parent }}
    />
  );
}
