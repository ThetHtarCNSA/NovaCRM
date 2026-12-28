import type {
  ActivityListResponse,
  ActivitySection,
  AttachmentListResponse,
  KanbanResponse,
  ListViewsResponse,
  NoteListResponse,
  RecordDetail,
  RecordHistoryResponse,
  RecordListResponse,
  RecordObjectDescribe,
  RelatedList,
  RelatedListPage,
  RelatedListsResponse,
  SearchResponse,
  SearchSection,
} from '@novacrm/shared';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { activitiesPath } from './activities';
import { historyPath, recordApiPath } from './record-extras';
import { apiGet, ServerApiError } from './server-api';

/*
 * Server Component loaders of the record pages. An unknown object or record
 * (or one the user may not see, e.g. an object In Development) shows the 404
 * page; 403 sends the user home (apiGet).
 */

const objectPath = (apiName: string) => `/records/${encodeURIComponent(apiName)}`;

async function orNotFound<T>(load: () => Promise<T>, statuses = [404]): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (error instanceof ServerApiError && statuses.includes(error.status)) notFound();
    throw error;
  }
}

const fetchDescribe = cache((apiName: string, locale: string): Promise<RecordObjectDescribe> =>
  apiGet<RecordObjectDescribe>(`${objectPath(apiName)}/describe`, locale),
);

/** GET /records/:object/describe, cached per request (metadata and page share it). */
export const loadDescribe = (apiName: string, locale: string): Promise<RecordObjectDescribe> =>
  orNotFound(() => fetchDescribe(apiName, locale));

/** The list views the user can choose, and the one used last. */
export const loadListViews = (apiName: string, locale: string): Promise<ListViewsResponse> =>
  orNotFound(() => apiGet<ListViewsResponse>(`${objectPath(apiName)}/list-views`, locale));

/**
 * One page of GET /records/:object. Returns null when the API refuses the
 * list parameters (400, e.g. an outdated cursor or a field no longer
 * sortable) so the page can fall back to the first page.
 */
export async function loadRecordList(
  apiName: string,
  query: string,
  locale: string,
): Promise<RecordListResponse | null> {
  try {
    return await orNotFound(() =>
      apiGet<RecordListResponse>(`${objectPath(apiName)}?${query}`, locale),
    );
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 400) return null;
    throw error;
  }
}

/** The list as a board; null when the API refuses the parameters (like loadRecordList). */
export async function loadKanban(
  apiName: string,
  query: string,
  locale: string,
): Promise<KanbanResponse | null> {
  try {
    return await orNotFound(() =>
      apiGet<KanbanResponse>(`${objectPath(apiName)}/kanban?${query}`, locale),
    );
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 400) return null;
    throw error;
  }
}

/** GET /records/:object/:id, cached per request (a malformed id, 400, is a 404 too). */
export const loadRecord = cache(
  (apiName: string, id: string, locale: string): Promise<RecordDetail> =>
    orNotFound(
      () =>
        apiGet<RecordDetail>(
          `${objectPath(apiName)}/${encodeURIComponent(id)}?locale=${encodeURIComponent(locale)}`,
          locale,
        ),
      [400, 404],
    ),
);

/**
 * The related lists of a record, each with the describe of its child object.
 * A child object deleted between the two requests only loses its list: it
 * must not turn the whole record page into a 404.
 */
export async function loadRelatedLists(
  apiName: string,
  id: string,
  locale: string,
): Promise<{ list: RelatedList; describe: RecordObjectDescribe }[]> {
  const { relatedLists } = await orNotFound(() =>
    apiGet<RelatedListsResponse>(
      `${recordApiPath(apiName, id)}/related?locale=${encodeURIComponent(locale)}`,
      locale,
    ),
  );
  const loaded = await Promise.all(
    relatedLists.map(async (list) => {
      try {
        return { list, describe: await fetchDescribe(list.objectApiName, locale) };
      } catch (error) {
        if (error instanceof ServerApiError && error.status === 404) return null;
        throw error;
      }
    }),
  );
  return loaded.filter((entry) => entry !== null);
}

/** One page of 「すべて表示」; null when the API refuses the list parameters (like loadRecordList). */
export async function loadRelatedListPage(
  parent: { objectApiName: string; id: string },
  child: { objectApiName: string; fieldApiName: string },
  query: string,
  locale: string,
): Promise<RelatedListPage | null> {
  const path = [child.objectApiName, child.fieldApiName].map(encodeURIComponent).join('/');
  try {
    return await orNotFound(() =>
      apiGet<RelatedListPage>(
        `${recordApiPath(parent.objectApiName, parent.id)}/related/${path}?${query}`,
        locale,
      ),
    );
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 400) return null;
    throw error;
  }
}

/** null when the feature is off for the object (404), so the page just hides the section. */
async function orOff<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 404) return null;
    throw error;
  }
}

export const loadHistory = (apiName: string, id: string, locale: string) =>
  orOff(() => apiGet<RecordHistoryResponse>(historyPath(apiName, id, locale), locale));

export const loadNotes = (apiName: string, id: string, locale: string) =>
  orOff(() => apiGet<NoteListResponse>(`${recordApiPath(apiName, id)}/notes`, locale));

export const loadAttachments = (apiName: string, id: string, locale: string) =>
  orOff(() => apiGet<AttachmentListResponse>(`${recordApiPath(apiName, id)}/attachments`, locale));

export const loadActivities = (
  apiName: string,
  id: string,
  section: ActivitySection,
  locale: string,
) =>
  orOff(() => apiGet<ActivityListResponse>(activitiesPath(apiName, id, section, locale), locale));

/**
 * Global search: the sections with the describe of their object (one deleted
 * meanwhile only loses its section). 'too_broad' when the API stopped the
 * search because it took too long.
 */
export async function loadSearch(
  query: string,
  locale: string,
): Promise<{ section: SearchSection; describe: RecordObjectDescribe }[] | 'too_broad'> {
  let response: SearchResponse;
  try {
    response = await apiGet<SearchResponse>(
      `/search?${new URLSearchParams({ q: query, locale })}`,
      locale,
    );
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 422) return 'too_broad';
    throw error;
  }
  const loaded = await Promise.all(
    response.sections.map(async (section) => {
      const describe = await orOff(() => fetchDescribe(section.object.apiName, locale));
      return describe && { section, describe };
    }),
  );
  return loaded.filter((entry) => entry !== null);
}
