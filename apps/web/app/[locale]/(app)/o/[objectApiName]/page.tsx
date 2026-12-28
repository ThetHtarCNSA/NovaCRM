import { isKanbanGroupField, type KanbanResponse, RECORD_LIST_LIMITS } from '@novacrm/shared';
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { RecordListView } from '@/components/records/record-list-view';
import { kanbanQuery } from '@/lib/kanban';
import { localizedPlural } from '@/lib/labels';
import { resolveListView } from '@/lib/list-view';
import { loadDescribe, loadKanban, loadListViews, loadRecordList } from '@/lib/load-records';
import { apiListQuery, parseListState } from '@/lib/record-list';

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
 * columns, permissions and labels all come from GET /records/:object/describe
 * and the chosen list view. View, search, sort and the page are in the URL
 * (see lib/record-list.ts); without a view in the URL, the one used last.
 */
export default async function ObjectListPage({ params, searchParams }: Props) {
  const { locale, objectApiName } = await params;
  setRequestLocale(locale);
  const [describe, listViews] = await Promise.all([
    loadDescribe(objectApiName, locale),
    loadListViews(objectApiName, locale),
  ]);

  const resolved = resolveListView(parseListState(await searchParams), listViews);
  const { current, missing, remember } = resolved;
  let { state } = resolved;
  if (state.sort && !describe.fields.some((f) => f.apiName === state.sort && f.sortable)) {
    state = { ...state, sort: null, dir: 'desc', cursors: [], skip: 0 };
  }

  const views = { list: listViews.views, current, remember };
  // A new search (or Back to another one) starts with a fresh search box.
  const key = `${describe.apiName}|${current.key}|${state.q}`;
  if (current.view && current.view.status !== 'ok') {
    return (
      <RecordListView
        key={key}
        describe={describe}
        state={state}
        page={null}
        notice={null}
        views={views}
      />
    );
  }

  if (state.display === 'kanban') {
    let board: KanbanResponse | null = null;
    if (describe.fields.some(isKanbanGroupField)) {
      board = await loadKanban(describe.apiName, kanbanQuery(state, locale), locale);
      if (!board) {
        // A field of the URL is not on this object (any more): the view's own fields and order.
        state = { ...state, group: null, sum: null, sort: null, dir: 'desc' };
        board = await loadKanban(describe.apiName, kanbanQuery(state, locale), locale);
      }
    }
    return (
      <RecordListView
        key={key}
        describe={describe}
        state={state}
        page={null}
        board={board}
        notice={missing ? 'missingView' : null}
        views={views}
      />
    );
  }

  const limit = RECORD_LIST_LIMITS.defaultLimit;
  let page = await loadRecordList(describe.apiName, apiListQuery(state, locale, limit), locale);
  let reset = false;
  if (!page) {
    // Outdated cursor or a sort the API refuses: show the first page instead.
    state = { ...state, sort: null, dir: 'desc', cursors: [], skip: 0 };
    page = await loadRecordList(describe.apiName, apiListQuery(state, locale, limit), locale);
    reset = true;
  }
  if (!page) throw new Error(`GET /records/${describe.apiName} failed`);

  return (
    <RecordListView
      key={key}
      describe={describe}
      state={state}
      page={page}
      notice={missing ? 'missingView' : reset ? 'invalidState' : null}
      views={views}
    />
  );
}
