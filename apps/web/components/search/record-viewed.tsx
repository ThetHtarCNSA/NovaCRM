'use client';

import { useLocale } from 'next-intl';
import { useEffect, useRef } from 'react';
import { apiRequest } from '@/lib/api-error';
import { recordApiPath } from '@/lib/record-extras';

type Props = { objectApiName: string; recordId: string };

/**
 * Tells the API that the user opened this record (最近使ったデータ): once per
 * page view, not when its data is refreshed. Runs in the browser, so a page
 * that Next.js only prefetches does not count. A failure is ignored.
 */
export function RecordViewed({ objectApiName, recordId }: Props) {
  const locale = useLocale();
  const sent = useRef<string | null>(null);
  useEffect(() => {
    const path = recordApiPath(objectApiName, recordId);
    // Effects run twice in development (React Strict Mode).
    if (sent.current === path) return;
    sent.current = path;
    void apiRequest('POST', `${path}/viewed`, { locale });
  }, [objectApiName, recordId, locale]);
  return null;
}
