import type { ListViewDisplay, RecordDescribeField, RecordDetail } from '@novacrm/shared';

/*
 * List view (/o/[objectApiName]) state and cell links. Kept free of React for
 * unit tests.
 *
 * All list state lives in the URL, so reload, links and the browser's Back
 * button work:
 *   view=…       list view: all, mine, recent or an id (none: the one used last)
 *   display=kanban  the Kanban board instead of the table
 *   group=, sum=    its picklist and currency field, when changed on the board
 *   q=…          search text
 *   sort=Amount  sort key (a sortable field api_name); dir=asc|desc
 *   c=c1~c2~c3   cursor history: the API cursor of every page after the first,
 *                up to the current page (base64url cursors never contain "~")
 *   skip=N       pages dropped from the front of the history (see below)
 *
 * The API pages with cursors only (no "page 3"), so 前へ (previous) pops the
 * last cursor and 次へ (next) pushes the response's nextCursor. To keep URLs
 * short, the history keeps at most MAX_CURSOR_HISTORY_CHARS characters;
 * older cursors are dropped (counted in `skip`) and 前へ from the oldest
 * page left goes back to the first page.
 */

export const OBJECT_PATH_PREFIX = '/o';
export const CURSOR_SEPARATOR = '~';
export const MAX_CURSOR_HISTORY_CHARS = 6000;

export type SortDir = 'asc' | 'desc';

export interface ListState {
  /** null on related lists, and until the page has chosen the view (resolveListView()). */
  view: string | null;
  display: ListViewDisplay;
  /** Kanban fields chosen on the board; null = the view's own. */
  group: string | null;
  sum: string | null;
  q: string;
  /** null = the API default (newest first). */
  sort: string | null;
  dir: SortDir;
  /** Cursors of the pages after the first, up to the current one. */
  cursors: string[];
  /** Pages dropped from the front of `cursors`. */
  skip: number;
}

type SearchParams = Record<string, string | string[] | undefined>;

const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,20000}$/;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Locale-less path of an object's list. */
export function objectListPath(objectApiName: string): string {
  return `${OBJECT_PATH_PREFIX}/${encodeURIComponent(objectApiName)}`;
}

/** API path of an object's list views, or of one of them. */
export function listViewsPath(objectApiName: string, id?: string): string {
  const path = `/records/${encodeURIComponent(objectApiName)}/list-views`;
  return id === undefined ? path : `${path}/${encodeURIComponent(id)}`;
}

/** Locale-less path of a record page. */
export function recordPath(objectApiName: string, recordId: string): string {
  return `${objectListPath(objectApiName)}/${encodeURIComponent(recordId)}`;
}

/** Locale-less path of 「すべて表示」 of a related list. */
export function relatedListPath(
  parentObject: string,
  parentId: string,
  childObject: string,
  childField: string,
): string {
  return `${recordPath(parentObject, parentId)}/related/${encodeURIComponent(childObject)}/${encodeURIComponent(childField)}`;
}

/** Reads the list state from the page's search params (bad values are ignored). */
export function parseListState(params: SearchParams): ListState {
  const q = (first(params.q) ?? '').trim();
  const sortText = first(params.sort)?.trim();
  const sort = sortText ? sortText : null;
  const dirText = first(params.dir);
  const dir: SortDir =
    dirText === 'asc' || dirText === 'desc' ? dirText : sort === null ? 'desc' : 'asc';
  const cursors = (first(params.c) ?? '')
    .split(CURSOR_SEPARATOR)
    .filter((c) => CURSOR_PATTERN.test(c));
  const skipText = first(params.skip) ?? '';
  const skip = /^\d{1,6}$/.test(skipText) && cursors.length > 0 ? Number(skipText) : 0;
  return {
    view: first(params.view)?.trim() || null,
    display: first(params.display) === 'kanban' ? 'kanban' : 'table',
    group: first(params.group)?.trim() || null,
    sum: first(params.sum)?.trim() || null,
    q,
    sort,
    dir,
    cursors,
    skip,
  };
}

/** 1-based number of the current page. */
export function pageNumber(state: ListState): number {
  return state.skip + state.cursors.length + 1;
}

/** Query string of a list state (no leading "?"; '' for the default state). */
export function listQueryString(state: ListState): string {
  const params = new URLSearchParams();
  if (state.view) params.set('view', state.view);
  if (state.display === 'kanban') params.set('display', 'kanban');
  if (state.group) params.set('group', state.group);
  if (state.sum) params.set('sum', state.sum);
  if (state.q) params.set('q', state.q);
  if (state.sort) {
    params.set('sort', state.sort);
    params.set('dir', state.dir);
  }
  if (state.cursors.length > 0) {
    params.set('c', state.cursors.join(CURSOR_SEPARATOR));
    if (state.skip > 0) params.set('skip', String(state.skip));
  }
  return params.toString();
}

/** Locale-less href of the list in a given state. */
export function listHref(objectApiName: string, state: ListState): string {
  return listHrefAt(objectListPath(objectApiName), state);
}

/** Locale-less href of a list page at `path` (an object's list or a related list). */
export function listHrefAt(path: string, state: ListState): string {
  const query = listQueryString(state);
  return `${path}${query ? `?${query}` : ''}`;
}

/** Query string for GET /records/:object of the current page. */
export function apiListQuery(state: ListState, locale: string, limit: number): string {
  const params = new URLSearchParams({ limit: String(limit), locale });
  if (state.view) params.set('view', state.view);
  if (state.q) params.set('q', state.q);
  if (state.sort) {
    params.set('sort', state.sort);
    params.set('dir', state.dir);
  }
  const cursor = state.cursors.at(-1);
  if (cursor) params.set('cursor', cursor);
  return params.toString();
}

/** Query string of the CSV export: the whole list, whatever the page. */
export function exportQuery(state: ListState, locale: string): string {
  const params = new URLSearchParams({ locale });
  if (state.view) params.set('view', state.view);
  if (state.q) params.set('q', state.q);
  if (state.sort) {
    params.set('sort', state.sort);
    params.set('dir', state.dir);
  }
  return params.toString();
}

/** State of the next page (the history keeps at most MAX_CURSOR_HISTORY_CHARS). */
export function nextPageState(state: ListState, nextCursor: string): ListState {
  const cursors = [...state.cursors, nextCursor];
  let skip = state.skip;
  while (cursors.length > 1 && cursors.join(CURSOR_SEPARATOR).length > MAX_CURSOR_HISTORY_CHARS) {
    cursors.shift();
    skip += 1;
  }
  return { ...state, cursors, skip };
}

/** State of the previous page; null on the first page. */
export function previousPageState(state: ListState): ListState | null {
  if (state.cursors.length === 0) return null;
  const cursors = state.cursors.slice(0, -1);
  // The oldest kept page: its previous cursor was dropped, so go to the first page.
  if (cursors.length === 0) return { ...state, cursors: [], skip: 0 };
  return { ...state, cursors };
}

/**
 * State after clicking a column header: a new column sorts ascending, the
 * current one flips direction. Sorting starts again from the first page.
 * `current` is the order shown now (a list view may have its own).
 */
export function sortState(
  state: ListState,
  apiName: string,
  current: { field: string; dir: SortDir } | null = state.sort
    ? { field: state.sort, dir: state.dir }
    : null,
): ListState {
  const dir: SortDir = current?.field === apiName && current.dir === 'asc' ? 'desc' : 'asc';
  return { ...state, sort: apiName, dir, cursors: [], skip: 0 };
}

/** The cell of one column, as the list shows it. */
export type ListCell =
  | { kind: 'empty' }
  | { kind: 'text'; text: string }
  | { kind: 'record'; text: string; href: string }
  | { kind: 'external'; text: string; href: string }
  /** A formula that could not be computed: "#Error!" and why (ja / en). */
  | { kind: 'error'; text: string; message: { ja: string; en: string } };

/** Only http(s) URLs become links (never javascript: or data:). */
export function safeExternalUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** One cell: the record name links to the record, lookups to the related record, URL / email outward. */
export function listCell(
  objectApiName: string,
  record: Pick<RecordDetail, 'id' | 'name' | 'fields'>,
  field: Pick<RecordDescribeField, 'apiName' | 'type' | 'isNameField' | 'relatedObject'>,
): ListCell {
  const cell = record.fields[field.apiName];
  const text = cell?.display ?? null;
  if (field.isNameField) {
    return {
      kind: 'record',
      text: text ?? record.name,
      href: recordPath(objectApiName, record.id),
    };
  }
  if (cell?.error) return { kind: 'error', text: text ?? '#Error!', message: cell.error.message };
  if (text === null || text === '') return { kind: 'empty' };
  if (field.relatedObject && typeof cell?.value === 'string') {
    return field.relatedObject.readable
      ? { kind: 'record', text, href: recordPath(field.relatedObject.apiName, cell.value) }
      : { kind: 'text', text };
  }
  if (field.type === 'url') {
    const href = safeExternalUrl(cell?.value);
    return href ? { kind: 'external', text, href } : { kind: 'text', text };
  }
  if (field.type === 'email' && typeof cell?.value === 'string' && !/[\s?#]/.test(cell.value)) {
    return { kind: 'external', text, href: `mailto:${cell.value}` };
  }
  return { kind: 'text', text };
}
