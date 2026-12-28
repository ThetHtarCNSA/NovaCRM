import type { FieldTypeKey } from './field-types';
import type { RecordDetail } from './records';
import { SEARCHABLE_FIELD_TYPES } from './records';

/*
 * Global search (milestone 6-C) and the text normalization shared by global
 * search and the list view search.
 */

/** Global search: the record name and these types (list view search has no picklists). */
export const GLOBAL_SEARCH_FIELD_TYPES: readonly FieldTypeKey[] = [
  ...SEARCHABLE_FIELD_TYPES,
  'picklist',
  'multi_picklist',
];

export const SEARCH_LIMITS = {
  queryMaxLength: 100,
  /** The dropdown searches from this many characters on (Enter: from one). */
  suggestMinLength: 2,
  /** Records in the dropdown, all objects together. */
  suggestLimit: 8,
  /** Records per object and page of the results page. */
  pageSize: 10,
  /** 最近使ったデータ: shown / kept per user and object. */
  recentLimit: 10,
  recentKept: 50,
  /** Time limit of a search in the database. */
  timeoutMs: 2_000,
} as const;

/** ァ–ヶ (U+30A1–U+30F6) to ぁ–ゖ (U+3041–U+3096). 「ー」 is outside the range and stays. */
const KATAKANA = /[\u30A1-\u30F6]/g;
const KANA_OFFSET = 0x60;

/**
 * The form in which texts are compared by every search: NFKC (full-width ＡＢＣ０ →
 * ABC0, half-width ｱ → ア), lower case, then katakana as hiragana.
 *
 * Stored values are normalized by the SQL function `search_normalize()`
 * (migration 0015), because the index is kept by a database trigger. Both must
 * give the same result: search.db.test.ts compares them. Changing this
 * function needs a migration that changes the SQL one and rebuilds record_search.
 */
export function normalizeSearchText(text: string): string {
  // Lower case per character (like PostgreSQL): no word-final sigma, and İ gives one i.
  const lower = Array.from(text.normalize('NFKC'), (c) =>
    String.fromCodePoint(c.toLowerCase().codePointAt(0)!),
  ).join('');
  return lower.replace(KATAKANA, (c) => String.fromCharCode(c.charCodeAt(0) - KANA_OFFSET));
}

/** The normalized words of a query (split at spaces, 全角 too; each one once). */
export function searchWords(query: string): string[] {
  return [...new Set(normalizeSearchText(query).split(/\s+/).filter(Boolean))];
}

/** Long enough for the type-ahead dropdown. */
export function canSuggest(query: string): boolean {
  return Array.from(searchWords(query).join('')).length >= SEARCH_LIMITS.suggestMinLength;
}

// --- API shapes ---------------------------------------------------------------------------

export interface SearchObject {
  apiName: string;
  labelJa: string;
  labelEn: string;
  pluralJa: string;
  pluralEn: string;
  color: string | null;
}

/** The visible field that matched, when the record name does not explain the hit. */
export interface SearchMatch {
  fieldApiName: string;
  labelJa: string;
  labelEn: string;
  /** Display value in the request's language. */
  display: string;
}

/** GET /search/suggest?q=: at most SEARCH_LIMITS.suggestLimit records, best object first. */
export interface SearchSuggestResponse {
  groups: { object: SearchObject; hits: SearchSuggestion[] }[];
}

export interface SearchSuggestion {
  id: string;
  name: string;
  match: SearchMatch | null;
}

/** GET /search?q= (one section per object with hits) and ?q=&object=&cursor= (the next page). */
export interface SearchResponse {
  sections: SearchSection[];
}

export interface SearchSection {
  object: SearchObject;
  hits: SearchHit[];
  /** Pass as `cursor` (with `object`) for more; null when there are no more. */
  nextCursor: string | null;
}

export interface SearchHit {
  record: RecordDetail;
  match: SearchMatch | null;
}

/** GET /search/recent: the caller's last viewed records, newest first. */
export interface RecentRecordsResponse {
  records: { object: SearchObject; id: string; name: string; viewedAt: string }[];
}
