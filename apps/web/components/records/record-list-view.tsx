'use client';

import type { RecordDetail, RecordListResponse, RecordObjectDescribe } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useState } from 'react';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import {
  buttonClass,
  cardClass,
  inputClass,
  primaryButtonClass,
  tableClass,
} from '@/components/setup/styles';
import { Link, useRouter } from '@/i18n/navigation';
import { takeFlashMessage } from '@/lib/flash-message';
import { localizedLabel, localizedPlural } from '@/lib/labels';
import {
  type ListState,
  listCell,
  listHref,
  nextPageState,
  pageNumber,
  previousPageState,
  recordPath,
  sortState,
} from '@/lib/record-list';
import { FormulaError } from './detail/field-value';
import { DeleteRecordDialog } from './delete-record-dialog';
import { HelpTip } from './help-tip';
import { RecordFormDialog } from './form/record-form-dialog';
import { ObjectIcon } from './object-icon';

type Props = {
  describe: RecordObjectDescribe;
  state: ListState;
  page: RecordListResponse;
  /** The URL's list settings were refused, so the first page is shown. */
  reset: boolean;
};

const smallButtonClass =
  'inline-flex h-7 items-center rounded border border-input bg-white px-2 text-xs hover:bg-muted';

/**
 * List view (prototype "List"): record count, title, search, 新規, sortable
 * columns from the page layout, row Edit / Delete, 前へ / 次へ. Buttons only
 * appear with the matching object permission (the API enforces it too).
 */
export function RecordListView({ describe, state, page, reset }: Props) {
  const t = useTranslations('RecordList');
  const locale = useLocale();
  const router = useRouter();
  const [query, setQuery] = useState(state.q);
  /** The open create (recordId null) / edit form. */
  const [form, setForm] = useState<{ recordId: string | null } | null>(null);
  const [deleting, setDeleting] = useState<RecordDetail | null>(null);
  const [status, setStatus] = useState<Status | null>(
    reset ? { kind: 'error', text: t('invalidState') } : null,
  );

  // A message from the previous page (e.g. the record page after 削除).
  useEffect(() => {
    const flash = takeFlashMessage();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is client-only
    if (flash) setStatus({ kind: 'success', text: flash });
  }, []);

  const { permissions } = describe;
  const columns = describe.listColumns.flatMap((name) => {
    const field = describe.fields.find((f) => f.apiName === name);
    return field ? [field] : [];
  });
  const hasActions = permissions.edit || permissions.delete;
  const previous = previousPageState(state);
  const next = page.nextCursor ? nextPageState(state, page.nextCursor) : null;
  const href = (s: ListState) => listHref(describe.apiName, s);

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    router.push(href({ ...state, q: query.trim(), cursors: [], skip: 0 }));
  }

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 p-5">
      <section className={`${cardClass} flex flex-wrap items-center gap-3 px-5 py-4`}>
        <ObjectIcon describe={describe} />
        <div className="flex-[1_1_200px]">
          <div className="text-xs text-[#5C5C5C]" data-testid="record-count">
            {t('count', { count: page.totalCount })}
          </div>
          <h1 className="m-0 text-xl font-bold">{localizedPlural(describe, locale)}</h1>
        </div>
        <form role="search" onSubmit={onSearch} className="flex gap-2">
          <input
            type="search"
            className={`${inputClass} h-9 w-60`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('search')}
            aria-label={t('search')}
            maxLength={100}
          />
          <button type="submit" className={buttonClass}>
            {t('searchButton')}
          </button>
        </form>
        {permissions.create && (
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => setForm({ recordId: null })}
          >
            {t('new')}
          </button>
        )}
      </section>

      <StatusMessage status={status} />

      <section className={`${cardClass} overflow-x-auto`}>
        <table className={`${tableClass} min-w-[640px]`} data-testid="record-table">
          <thead>
            <tr>
              {columns.map((field) => {
                const label = localizedLabel(field, locale);
                const active = state.sort === field.apiName;
                return (
                  <th
                    key={field.apiName}
                    scope="col"
                    aria-sort={
                      active ? (state.dir === 'asc' ? 'ascending' : 'descending') : undefined
                    }
                    data-testid={`column-${field.apiName}`}
                  >
                    {field.sortable ? (
                      <Link
                        href={href(sortState(state, field.apiName))}
                        className="inline-flex items-center gap-1 hover:text-primary"
                        aria-label={t('sortBy', { label })}
                      >
                        {label}
                        <span aria-hidden="true" className="text-[10px]">
                          {active ? (state.dir === 'asc' ? '▲' : '▼') : ''}
                        </span>
                        {active && (
                          <span className="sr-only">
                            {state.dir === 'asc' ? t('sortedAsc') : t('sortedDesc')}
                          </span>
                        )}
                      </Link>
                    ) : field.type === 'formula' ? (
                      <span className="inline-flex items-center gap-1">
                        {label}
                        <HelpTip
                          id={`column-tip-${field.apiName}`}
                          text={t('formulaNotSortable')}
                        />
                      </span>
                    ) : (
                      label
                    )}
                  </th>
                );
              })}
              {hasActions && (
                <th scope="col" className="w-36">
                  <span className="sr-only">{t('actions')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {page.records.length === 0 && (
              <tr>
                <td
                  colSpan={columns.length + (hasActions ? 1 : 0)}
                  className="py-8 text-center text-muted-foreground"
                  data-testid="record-empty"
                >
                  {state.q ? t('noMatch') : t('empty')}
                </td>
              </tr>
            )}
            {page.records.map((record) => (
              <tr key={record.id} data-testid="record-row">
                {columns.map((field) => {
                  const cell = listCell(describe.apiName, record, field);
                  const content =
                    cell.kind === 'record' ? (
                      <Link href={cell.href} className="text-primary hover:underline">
                        {cell.text}
                      </Link>
                    ) : cell.kind === 'external' ? (
                      <a
                        href={cell.href}
                        className="text-primary hover:underline"
                        {...(field.type === 'url'
                          ? { target: '_blank', rel: 'noopener noreferrer' }
                          : {})}
                      >
                        {cell.text}
                      </a>
                    ) : cell.kind === 'text' ? (
                      cell.text
                    ) : cell.kind === 'error' ? (
                      <FormulaError text={cell.text} message={cell.message} locale={locale} />
                    ) : null;
                  return field.isNameField ? (
                    <th key={field.apiName} scope="row" className="font-semibold">
                      {content}
                    </th>
                  ) : (
                    <td key={field.apiName}>{content}</td>
                  );
                })}
                {hasActions && (
                  <td>
                    <div
                      className="flex justify-end gap-1.5"
                      role="group"
                      aria-label={t('rowActions', { name: record.name })}
                    >
                      {permissions.edit && (
                        <button
                          type="button"
                          className={smallButtonClass}
                          onClick={() => setForm({ recordId: record.id })}
                        >
                          {t('edit')}
                        </button>
                      )}
                      {permissions.delete && (
                        <button
                          type="button"
                          className={`${smallButtonClass} text-destructive`}
                          onClick={() => setDeleting(record)}
                        >
                          {t('delete')}
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {(previous || next) && (
        <nav aria-label={t('pagination')} className="flex items-center justify-end gap-3 text-sm">
          <span data-testid="page-number">{t('page', { page: pageNumber(state) })}</span>
          {previous ? (
            <Link href={href(previous)} className={buttonClass} rel="prev">
              {t('previous')}
            </Link>
          ) : (
            <button type="button" className={buttonClass} disabled>
              {t('previous')}
            </button>
          )}
          {next ? (
            <Link href={href(next)} className={buttonClass} rel="next">
              {t('next')}
            </Link>
          ) : (
            <button type="button" className={buttonClass} disabled>
              {t('next')}
            </button>
          )}
        </nav>
      )}

      {form && (
        <RecordFormDialog
          describe={describe}
          recordId={form.recordId}
          onClose={() => setForm(null)}
          onSaved={(record, created) => {
            setForm(null);
            if (created) {
              // Like Salesforce: a new record opens on its own page.
              router.push(recordPath(describe.apiName, record.id));
              return;
            }
            setStatus({ kind: 'success', text: t('saved', { name: record.name }) });
            router.refresh();
          }}
        />
      )}
      <DeleteRecordDialog
        objectApiName={describe.apiName}
        record={deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        onDeleted={(message) => {
          setDeleting(null);
          setStatus({ kind: 'success', text: message });
          router.refresh();
        }}
      />
    </div>
  );
}
