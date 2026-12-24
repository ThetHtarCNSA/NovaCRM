'use client';

import {
  canSuggest,
  type RecentRecordsResponse,
  SEARCH_LIMITS,
  type SearchSuggestResponse,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { SearchIcon } from '@/components/ui/icons';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import {
  moveActive,
  type OptionGroup,
  recentOptions,
  SEARCH_PATH,
  type SearchOption,
  searchPath,
  suggestGroups,
} from '@/lib/global-search';
import { localizedLabel, localizedPlural } from '@/lib/labels';
import { cn } from '@/lib/utils';

const SEARCH_DELAY_MS = 250;

type Panel =
  | { kind: 'recent'; options: SearchOption[] }
  | { kind: 'results'; query: string; groups: OptionGroup[] }
  | { kind: 'error'; message: string };

/**
 * Search box of the header (prototype). Empty: 最近使ったデータ. From two
 * characters on: a dropdown with the best hits by object. Enter (or the last
 * row) opens the results page; ↑ ↓ Enter opens a record.
 *
 * Japanese IME: nothing is searched while a text is being composed, and the
 * Enter that confirms the conversion does not submit.
 */
export function GlobalSearch() {
  const t = useTranslations('Search');
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  // The box shows the query of the results page (also after Back / a direct link).
  const urlQuery = pathname === SEARCH_PATH ? (params.get('q') ?? '') : '';
  const [shownUrlQuery, setShownUrlQuery] = useState(urlQuery);
  const [text, setText] = useState(urlQuery);
  if (shownUrlQuery !== urlQuery) {
    setShownUrlQuery(urlQuery);
    setText(urlQuery);
  }

  const [open, setOpen] = useState(false);
  const [composing, setComposing] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [active, setActive] = useState(-1);

  const query = text.trim();
  const mode = query === '' ? 'recent' : canSuggest(query) ? 'results' : 'none';

  useEffect(() => {
    if (!open || composing || mode === 'none') return;
    let stale = false;
    const load = async () => {
      let next: Panel;
      if (mode === 'recent') {
        const result = await apiRequest<RecentRecordsResponse>('GET', '/search/recent', { locale });
        next = result.ok
          ? { kind: 'recent', options: recentOptions(result.data) }
          : { kind: 'error', message: result.error.message ?? t('error') };
      } else {
        const search = new URLSearchParams({ q: query, locale });
        const result = await apiRequest<SearchSuggestResponse>('GET', `/search/suggest?${search}`, {
          locale,
        });
        next = result.ok
          ? { kind: 'results', query, groups: suggestGroups(result.data) }
          : { kind: 'error', message: result.error.message ?? t('error') };
      }
      if (stale) return;
      setActive(-1);
      setPanel(next);
    };
    const timer = setTimeout(() => void load(), mode === 'recent' ? 0 : SEARCH_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open, composing, mode, query, locale, t]);

  // What was loaded for another text is not shown (recent records ↔ results).
  const shown =
    panel === null || mode === 'none' || (panel.kind !== 'error' && panel.kind !== mode)
      ? null
      : panel;
  const groups = shown?.kind === 'results' ? shown.groups : [];
  const options =
    shown?.kind === 'recent' ? shown.options : groups.flatMap((group) => group.options);
  // The last row of the results: 「…」の検索結果をすべて表示.
  const allIndex = shown?.kind === 'results' && options.length > 0 ? options.length : -1;
  const count = options.length + (allIndex >= 0 ? 1 : 0);
  const visible = open && mode !== 'none';

  const close = () => {
    setOpen(false);
    setPanel(null);
    setActive(-1);
  };

  const leave = () => {
    close();
    inputRef.current?.blur();
  };

  function openOption() {
    setText('');
    leave();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const option = options[active];
    if (option) {
      openOption();
      router.push(option.href);
    } else if (query) {
      leave();
      router.push(searchPath(query.slice(0, SEARCH_LIMITS.queryMaxLength)));
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Safari sends the confirming Enter after compositionend, with keyCode 229.
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) setOpen(true);
      else if (count > 0)
        setActive((i) => moveActive(i, event.key === 'ArrowDown' ? 1 : -1, count));
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      close();
    }
  }

  const optionId = (index: number) => `${listId}-${index}`;
  const optionClass = (index: number) =>
    cn('block px-3 py-2 text-sm', index === active ? 'bg-[#D8E6FE]' : 'hover:bg-[#EEF4FF]');

  const renderOption = (option: SearchOption, index: number, showObject: boolean) => (
    <Link
      key={option.id}
      id={optionId(index)}
      role="option"
      aria-selected={index === active}
      tabIndex={-1}
      href={option.href}
      // The list only needs the page when it is opened.
      prefetch={false}
      className={optionClass(index)}
      data-testid="search-option"
      onClick={openOption}
    >
      <span className="block truncate font-semibold text-primary">{option.name}</span>
      {showObject && (
        <span className="block truncate text-xs text-[#5C5C5C]">
          {localizedLabel(option.object, locale)}
        </span>
      )}
      {option.hint && (
        <span className="block truncate text-xs text-[#5C5C5C]">
          {t('match', { field: localizedLabel(option.hint, locale), value: option.hint.display })}
        </span>
      )}
    </Link>
  );

  let index = 0;
  return (
    <form
      role="search"
      onSubmit={onSubmit}
      className="relative order-last w-full md:order-none md:w-auto md:max-w-xl md:flex-[3]"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[#706E6B]" />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        enterKeyHint="search"
        autoComplete="off"
        data-testid="global-search"
        aria-label={t('label')}
        placeholder={t('placeholder')}
        aria-expanded={visible}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={visible && active >= 0 ? optionId(active) : undefined}
        maxLength={SEARCH_LIMITS.queryMaxLength}
        className="h-[34px] w-full rounded-md border-none bg-white pr-2.5 pl-9 text-sm text-foreground outline-none placeholder:text-[#706E6B] focus-visible:ring-2 focus-visible:ring-[#1AB9FF]"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setActive(-1);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
      {visible && (
        <div
          data-testid="search-panel"
          // Keeps the focus in the box, so a click is not lost to onBlur.
          onMouseDown={(event) => event.preventDefault()}
          className="absolute top-full right-0 left-0 z-50 mt-1 max-h-[70vh] overflow-y-auto rounded-md border border-[#DDDBDA] bg-white py-1 text-foreground shadow-lg"
        >
          {mode === 'recent' && (
            <div className="px-3 py-1.5 text-xs font-bold text-[#3E3E3C]">{t('recent')}</div>
          )}
          <div id={listId} role="listbox" aria-label={mode === 'recent' ? t('recent') : t('label')}>
            {shown?.kind === 'recent' &&
              shown.options.map((option) => renderOption(option, index++, true))}
            {groups.map((group) => (
              <div
                key={group.object.apiName}
                role="group"
                aria-label={localizedPlural(group.object, locale)}
                data-testid={`search-group-${group.object.apiName}`}
              >
                <div
                  aria-hidden="true"
                  className="bg-[#F3F3F3] px-3 py-1 text-xs font-semibold text-[#3E3E3C]"
                >
                  {localizedPlural(group.object, locale)}
                </div>
                {group.options.map((option) => renderOption(option, index++, false))}
              </div>
            ))}
            {shown?.kind === 'results' && allIndex >= 0 && (
              <Link
                id={optionId(allIndex)}
                role="option"
                aria-selected={allIndex === active}
                tabIndex={-1}
                href={searchPath(shown.query)}
                prefetch={false}
                className={cn(optionClass(allIndex), 'border-t border-[#E5E5E5] text-primary')}
                data-testid="search-all"
                onClick={leave}
              >
                {t('showAll', { query: shown.query })}
              </Link>
            )}
          </div>
          <div role="status" className="text-[13px] text-[#5C5C5C]">
            {!shown && <p className="m-0 px-3 py-2">{t('loading')}</p>}
            {shown?.kind === 'error' && (
              <p className="m-0 px-3 py-2 text-destructive">{shown.message}</p>
            )}
            {shown && shown.kind !== 'error' && options.length === 0 && (
              <p className="m-0 px-3 py-2">
                {shown.kind === 'recent' ? t('noRecent') : t('noResults')}
              </p>
            )}
          </div>
        </div>
      )}
    </form>
  );
}
