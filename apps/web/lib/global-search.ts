import type { RecentRecordsResponse, SearchObject, SearchSuggestResponse } from '@novacrm/shared';
import { recordPath } from './record-list';

/** Header search box and results page (/search?q=…). Kept free of React for unit tests. */

export const SEARCH_PATH = '/search';

/** Locale-less path of the results page. */
export function searchPath(query: string): string {
  return `${SEARCH_PATH}?${new URLSearchParams({ q: query.trim() })}`;
}

/** Locale-less path of a record found by the search. */
export const hitPath = (object: Pick<SearchObject, 'apiName'>, id: string) =>
  recordPath(object.apiName, id);

export interface SearchOption {
  id: string;
  name: string;
  href: string;
  object: SearchObject;
  /** 「項目: 値」 when the match is not in the name. */
  hint: { labelJa: string; labelEn: string; display: string } | null;
}

export interface OptionGroup {
  object: SearchObject;
  options: SearchOption[];
}

export function suggestGroups({ groups }: SearchSuggestResponse): OptionGroup[] {
  return groups.map(({ object, hits }) => ({
    object,
    options: hits.map((h) => ({
      id: h.id,
      name: h.name,
      href: hitPath(object, h.id),
      object,
      hint: h.match,
    })),
  }));
}

/** 最近使ったデータ: one list in the order of viewing (the object is shown on each row). */
export function recentOptions({ records }: RecentRecordsResponse): SearchOption[] {
  return records.map((r) => ({
    id: r.id,
    name: r.name,
    href: hitPath(r.object, r.id),
    object: r.object,
    hint: null,
  }));
}

/** ↑ ↓ through `count` options, with -1 (nothing chosen: Enter searches) between the ends. */
export function moveActive(active: number, step: 1 | -1, count: number): number {
  const next = active + step;
  if (next < -1) return count - 1;
  return next >= count ? -1 : next;
}
