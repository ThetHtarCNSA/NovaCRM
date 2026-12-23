import type { RecordDetail, RecordListResponse, RecordObjectDescribe } from '@novacrm/shared';
import { notFound } from 'next/navigation';
import { cache } from 'react';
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

/** GET /records/:object/describe, cached per request (metadata and page share it). */
export const loadDescribe = cache(
  (apiName: string, locale: string): Promise<RecordObjectDescribe> =>
    orNotFound(() => apiGet<RecordObjectDescribe>(`${objectPath(apiName)}/describe`, locale)),
);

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
