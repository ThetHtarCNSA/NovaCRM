'use client';

import {
  USER_LOOKUP_LIMIT,
  USER_LOOKUP_QUERY_MAX_LENGTH,
  type UserLookupItem,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type KeyboardEvent, useEffect, useId, useState } from 'react';
import { inputClass } from '@/components/setup/styles';
import { apiRequest } from '@/lib/api-error';

type Props = {
  label: string;
  value: UserLookupItem | null;
  onChange: (user: UserLookupItem | null) => void;
  disabled: boolean;
};

const SEARCH_DELAY_MS = 250;

type Search =
  { state: 'loading' } | { state: 'done'; users: UserLookupItem[] } | { state: 'error' };

/**
 * Finds an active user by name (GET /users/lookup): a search box over an
 * always-open list. Pick with the mouse or ↑ ↓ Enter. The second line (role
 * or email local part) tells people with the same name apart.
 */
export function UserPicker({ label, value, onChange, disabled }: Props) {
  const t = useTranslations('UserPicker');
  const locale = useLocale();
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [search, setSearch] = useState<Search>({ state: 'loading' });

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ q: query.trim(), locale });
      const result = await apiRequest<UserLookupItem[]>('GET', `/users/lookup?${params}`, {
        locale,
      });
      if (stale) return;
      setActive(0);
      setSearch(result.ok ? { state: 'done', users: result.data } : { state: 'error' });
    }, SEARCH_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, locale]);

  const users = search.state === 'done' ? search.users : [];

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => Math.max(0, Math.min(i + step, users.length - 1)));
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const user = users[active];
      if (user) onChange(user);
    }
  }

  return (
    <div className="flex flex-col gap-1.5 text-[13px]">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        className={inputClass}
        placeholder={t('placeholder')}
        maxLength={USER_LOOKUP_QUERY_MAX_LENGTH}
        value={query}
        disabled={disabled}
        aria-expanded
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={users[active] ? `${id}-${active}` : undefined}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <ul
        id={`${id}-list`}
        role="listbox"
        aria-label={label}
        className="m-0 h-56 list-none overflow-y-auto rounded-md border border-[#DDDBDA] bg-white p-0 py-1 text-sm"
      >
        {search.state !== 'done' && (
          <li role="presentation" className="px-3 py-2 text-muted-foreground">
            {search.state === 'error' ? t('error') : t('loading')}
          </li>
        )}
        {search.state === 'done' && users.length === 0 && (
          <li role="presentation" className="px-3 py-2 text-muted-foreground">
            {t('noResults')}
          </li>
        )}
        {users.map((user, i) => {
          const selected = value?.id === user.id;
          return (
            <li
              key={user.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={selected}
              className={`flex cursor-pointer items-baseline gap-2 px-3 py-2 ${selected ? 'bg-[#D8E6FE] font-semibold' : i === active ? 'bg-[#EEF4FF]' : ''}`}
              onClick={() => !disabled && onChange(user)}
              onMouseEnter={() => setActive(i)}
            >
              <span>{user.name}</span>
              <span className="text-xs font-normal text-[#5C5C5C]">{user.secondary}</span>
            </li>
          );
        })}
        {users.length === USER_LOOKUP_LIMIT && (
          <li role="presentation" className="px-3 py-2 text-xs text-muted-foreground">
            {t('more', { count: USER_LOOKUP_LIMIT })}
          </li>
        )}
      </ul>
    </div>
  );
}
