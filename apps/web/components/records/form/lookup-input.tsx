'use client';

import {
  RECORD_LIST_LIMITS,
  type RecordListResponse,
  type RecordRelatedObject,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { inputClass } from '@/components/setup/styles';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import type { LookupFormValue } from '@/lib/record-form';

type Props = {
  id: string;
  labelId: string;
  relatedObject: RecordRelatedObject | null;
  value: LookupFormValue | null;
  onChange: (value: LookupFormValue | null) => void;
  disabled: boolean;
  invalid: boolean;
  describedBy: string | undefined;
  required: boolean;
};

/** One search result; `secondary` tells people with the same name apart. */
export type SearchOption = LookupFormValue & { secondary?: string };

type SearchInputProps = Omit<Props, 'relatedObject'> & {
  /** null = the search failed. Must be stable (useCallback): a new function searches again. */
  search: (query: string) => Promise<SearchOption[] | null>;
  placeholder: string;
};

const RESULT_LIMIT = 10;
const SEARCH_DELAY_MS = 250;

type Search =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'done'; results: SearchOption[] }
  | { state: 'error' };

/**
 * Lookup / Master-Detail input: finds records of the related object
 * (GET /records/:object?q=…, record name and text fields).
 */
export function LookupInput({ relatedObject, disabled, ...props }: Props) {
  const t = useTranslations('RecordForm');
  const locale = useLocale();
  const apiName = relatedObject?.apiName;
  const search = useCallback(
    async (query: string) => {
      const params = new URLSearchParams({ limit: String(RESULT_LIMIT), locale });
      const q = query.slice(0, RECORD_LIST_LIMITS.searchMaxLength);
      if (q) params.set('q', q);
      const result = await apiRequest<RecordListResponse>(
        'GET',
        `/records/${encodeURIComponent(apiName ?? '')}?${params}`,
        { locale },
      );
      return result.ok ? result.data.records.map((r) => ({ id: r.id, name: r.name })) : null;
    },
    [apiName, locale],
  );
  return (
    <SearchInput
      {...props}
      search={search}
      placeholder={
        relatedObject
          ? t('lookupPlaceholder', { object: localizedLabel(relatedObject, locale) })
          : ''
      }
      disabled={disabled || relatedObject?.readable !== true}
    />
  );
}

/**
 * Type to search, pick a result with the mouse or ↑ ↓ Enter. The chosen one
 * is shown with a clear (×) button.
 */
export function SearchInput({
  id,
  labelId,
  search: runSearch,
  placeholder,
  value,
  onChange,
  disabled,
  invalid,
  describedBy,
  required,
}: SearchInputProps) {
  const t = useTranslations('RecordForm');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [search, setSearch] = useState<Search>({ state: 'idle' });
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = `${id}-results`;
  const usable = !disabled;

  useEffect(() => {
    if (!open) return;
    let stale = false;
    const timer = setTimeout(async () => {
      setSearch({ state: 'loading' });
      const found = await runSearch(query.trim());
      if (stale) return;
      setActive(0);
      setSearch(found ? { state: 'done', results: found } : { state: 'error' });
    }, SEARCH_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open, query, runSearch]);

  const results = search.state === 'done' ? search.results : [];

  function choose({ id: recordId, name }: SearchOption) {
    onChange({ id: recordId, name });
    setQuery('');
    setOpen(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) setOpen(true);
      else setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter') {
      // Never submit the form from the search box.
      event.preventDefault();
      const record = results[active];
      if (open && record) choose(record);
    } else if (event.key === 'Escape' && open) {
      // Close the list, not the dialog.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  if (value) {
    return (
      <div
        className={`${inputClass} flex items-center gap-2 ${usable ? '' : 'bg-[#F3F3F3]'}`}
        data-testid={`lookup-${id}`}
      >
        <input
          id={id}
          type="text"
          readOnly
          className="min-w-0 flex-1 truncate bg-transparent outline-none"
          value={value.name}
          disabled={!usable}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
        {usable && (
          <button
            type="button"
            className="rounded px-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={t('lookupClear', { name: value.name })}
            onClick={() => {
              onChange(null);
              setTimeout(() => inputRef.current?.focus(), 0);
            }}
          >
            ×
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative">
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        className={inputClass}
        placeholder={placeholder}
        disabled={!usable}
        value={query}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-required={required || undefined}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => usable && setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-labelledby={labelId}
          className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-[#DDDBDA] bg-white py-1 text-sm shadow-lg"
        >
          {search.state !== 'done' && (
            <li role="presentation" className="px-3 py-2 text-muted-foreground">
              {search.state === 'error' ? t('lookupError') : t('lookupLoading')}
            </li>
          )}
          {search.state === 'done' && results.length === 0 && (
            <li role="presentation" className="px-3 py-2 text-muted-foreground">
              {t('lookupNoResults')}
            </li>
          )}
          {results.map((record, i) => (
            <li
              key={record.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`cursor-pointer px-3 py-2 ${i === active ? 'bg-[#EEF4FF]' : ''}`}
              // mousedown: choose before the input's blur closes the list.
              onMouseDown={(e) => {
                e.preventDefault();
                choose(record);
              }}
              onMouseEnter={() => setActive(i)}
            >
              {record.name}
              {record.secondary && (
                <span className="ml-2 text-xs text-[#5C5C5C]">{record.secondary}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
