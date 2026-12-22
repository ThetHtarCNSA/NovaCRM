import type { ObjectDetail } from '@novacrm/shared';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { apiGet, ServerApiError } from './server-api';

/**
 * GET /metadata/objects/:apiName for a Setup page; an unknown object shows
 * the 404 page. Cached per request (generateMetadata and the page share it).
 */
export const loadObject = cache(async (apiName: string, locale: string): Promise<ObjectDetail> => {
  try {
    return await apiGet<ObjectDetail>(`/metadata/objects/${encodeURIComponent(apiName)}`, locale);
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 404) notFound();
    throw error;
  }
});
