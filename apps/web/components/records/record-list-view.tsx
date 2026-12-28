'use client';

import type {
  KanbanResponse,
  ListView,
  RecordDetail,
  RecordListResponse,
  RecordObjectDescribe,
  RelatedListInfo,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useState } from 'react';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import {
  buttonClass,
  cardClass,
  inputClass,
  primaryButtonClass,
  smallButtonClass,
  tableClass,
} from '@/components/setup/styles';
import { Link, useRouter } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import { takeFlashMessage } from '@/lib/flash-message';
import { localizedLabel, localizedPlural } from '@/lib/labels';
import { type CurrentListView, effectiveSort, viewColumns } from '@/lib/list-view';
import { canCreateRelated } from '@/lib/record-detail';
import {
  type ListState,
  listHrefAt,
  listViewsPath,
  nextPageState,
  objectListPath,
  pageNumber,
  previousPageState,
  recordPath,
  relatedListPath,
  sortState,
} from '@/lib/record-list';
import { DeleteRecordDialog } from './delete-record-dialog';
import { HelpTip } from './help-tip';
import { RecordFormDialog } from './form/record-form-dialog';
import { InlineEditCell } from './list/inline-edit-cell';
import { KanbanBoard } from './list/kanban-board';
import { ListToolbar } from './list/list-toolbar';
import { ListViewMenu } from './list/list-view-menu';
import { ObjectIcon } from './object-icon';

type Props = {
  describe: RecordObjectDescribe;
  state: ListState;
  /** null when the list view cannot be shown (`views.current.view.status`). */
  page: RecordListResponse | null;
  /** The Kanban display (then `page` is null); null when no field can be grouped by. */
  board?: KanbanResponse | null;
  /** The URL's settings were refused (first page shown) or its view is gone (all records shown). */
  notice: 'invalidState' | 'missingView' | null;
  /** The view selector (object lists only). */
  views?: {
    list: ListView[];
    current: CurrentListView;
    /** The view was chosen now: save it as the one used last. */
    remember: boolean;
  };
  /** 「すべて表示」 of a related list: only the children of `parent`, with the list's columns. */
  related?: { info: RelatedListInfo; parent: { objectApiName: string; id: string; name: string } };
};

/**
 * List view (prototype "List"): record count, title, search, 新規, sortable
 * columns from the page layout, row Edit / Delete, 前へ / 次へ. Buttons only
 * appear with the matching object permission (the API enforces it too).
 */
export function RecordListView({
  describe,
  state,
  page,
  board = null,
  notice,
  views,
  related,
}: Props) {
  const t = useTranslations('RecordList');
  const locale = useLocale();
  const router = useRouter();
  const [query, setQuery] = useState(state.q);
  /** The open create (recordId null) / edit form. */
  const [form, setForm] = useState<{ recordId: string | null } | null>(null);
  const [deleting, setDeleting] = useState<RecordDetail | null>(null);
  const [status, setStatus] = useState<Status | null>(
    notice ? { kind: 'error', text: t(notice) } : null,
  );

  // A message from the previous page (e.g. the record page after 削除).
  useEffect(() => {
    const flash = takeFlashMessage();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is client-only
    if (flash) setStatus({ kind: 'success', text: flash });
  }, []);

  const remember = views?.remember ? { view: state.view, display: state.display } : null;
  const rememberBody = remember && JSON.stringify(remember);
  useEffect(() => {
    if (!rememberBody) return;
    // Best effort: a failure only means the next visit opens another view.
    void apiRequest<null>('PUT', `${listViewsPath(describe.apiName)}/last`, {
      locale,
      body: JSON.parse(rememberBody) as unknown,
    });
  }, [describe.apiName, locale, rememberBody]);

  /** Rows saved in place since the page was loaded. */
  const [edited, setEdited] = useState<Record<string, RecordDetail>>({});
  const [loadedPage, setLoadedPage] = useState(page);
  if (loadedPage !== page) {
    setLoadedPage(page);
    setEdited({});
  }
  const showError = (text: string | null) => setStatus(text ? { kind: 'error', text } : null);

  const { permissions } = describe;
  const view = views?.current.view ?? null;
  const usable = view === null || view.status === 'ok';
  const total = page?.totalCount ?? board?.totalCount;
  const sort = effectiveSort(state, view);
  const columns = viewColumns(
    related ? { ...describe, listColumns: related.info.columns } : describe,
    view,
  );
  const hasActions = permissions.edit || permissions.delete;
  const previous = previousPageState(state);
  const next = page?.nextCursor ? nextPageState(state, page.nextCursor) : null;
  const path = related
    ? relatedListPath(
        related.parent.objectApiName,
        related.parent.id,
        related.info.objectApiName,
        related.info.fieldApiName,
      )
    : objectListPath(describe.apiName);
  const href = (s: ListState) => listHrefAt(path, s);
  const canCreate = related ? canCreateRelated(related.info, describe) : permissions.create;

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    router.push(href({ ...state, q: query.trim(), cursors: [], skip: 0 }));
  }

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 p-5">
      {related && (
        <Link
          href={recordPath(related.parent.objectApiName, related.parent.id)}
          className="text-sm text-primary hover:underline"
        >
          ← {t('backToRecord', { name: related.parent.name })}
        </Link>
      )}
      <section className={`${cardClass} flex flex-wrap items-center gap-3 px-5 py-4`}>
        <ObjectIcon describe={describe} />
        <div className="flex-[1_1_200px]">
          <div className="text-xs text-[#5C5C5C]" data-testid="record-count">
            {total === undefined ? '—' : t('count', { count: total })}
          </div>
          <h1 className="m-0 text-xl font-bold">
            {related ? localizedLabel(related.info, locale) : localizedPlural(describe, locale)}
          </h1>
          {views && (
            <ListViewMenu
              describe={describe}
              state={state}
              views={views.list}
              current={views.current}
              onMessage={(text) => setStatus({ kind: 'success', text })}
            />
          )}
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
        {views && (
          <ListToolbar
            describe={describe}
            state={state}
            board={board}
            usable={usable}
            onError={showError}
          />
        )}
        {canCreate && (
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

      {page === null && view && view.status !== 'ok' && (
        <section
          className={`${cardClass} px-5 py-8 text-center text-sm`}
          role="alert"
          data-testid="list-view-problem"
        >
          <p className="m-0 font-semibold">{t(`viewProblem.${view.status}`)}</p>
          <p className="m-0 mt-1.5 text-muted-foreground">
            {t(view.editable ? 'viewProblemEdit' : 'viewProblemAsk')}
          </p>
        </section>
      )}

      {usable &&
        page === null &&
        (board ? (
          <KanbanBoard
            describe={describe}
            state={state}
            initial={board}
            columns={columns}
            onError={showError}
          />
        ) : (
          <section className={`${cardClass} px-5 py-8 text-center text-sm text-muted-foreground`}>
            {t('noKanban')}
          </section>
        ))}

      {page && (
        <section className={`${cardClass} relative overflow-x-auto`}>
          <table className={`${tableClass} min-w-[640px]`} data-testid="record-table">
            <thead>
              <tr>
                {columns.map((field) => {
                  const label = localizedLabel(field, locale);
                  const active = sort?.field === field.apiName;
                  return (
                    <th
                      key={field.apiName}
                      scope="col"
                      aria-sort={
                        active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined
                      }
                      data-testid={`column-${field.apiName}`}
                    >
                      {field.sortable ? (
                        <Link
                          href={href(sortState(state, field.apiName, sort))}
                          className="inline-flex items-center gap-1 hover:text-primary"
                          aria-label={t('sortBy', { label })}
                        >
                          {label}
                          <span aria-hidden="true" className="text-[10px]">
                            {active ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
                          </span>
                          {active && (
                            <span className="sr-only">
                              {sort.dir === 'asc' ? t('sortedAsc') : t('sortedDesc')}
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
                    {state.q || view || state.view === 'recent' ? t('noMatch') : t('empty')}
                  </td>
                </tr>
              )}
              {page.records
                .map((loaded) => edited[loaded.id] ?? loaded)
                .map((record) => (
                  <tr key={record.id} data-testid="record-row">
                    {columns.map((field) => {
                      const content = (
                        <InlineEditCell
                          describe={describe}
                          record={record}
                          field={field}
                          onSaved={(saved) => setEdited((rows) => ({ ...rows, [saved.id]: saved }))}
                        />
                      );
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
      )}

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
          parent={
            related && form.recordId === null
              ? {
                  fieldApiName: related.info.fieldApiName,
                  id: related.parent.id,
                  name: related.parent.name,
                }
              : null
          }
          onCreatedMore={() => router.refresh()}
          onClose={() => setForm(null)}
          onSaved={(record, created) => {
            setForm(null);
            if (created && !related) {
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
