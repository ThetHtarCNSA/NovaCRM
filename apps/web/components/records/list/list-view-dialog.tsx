'use client';

import { LIST_VIEW_LIMITS, type ListView, type RecordObjectDescribe } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, type ReactNode, useId, useMemo, useState } from 'react';
import { useCurrentUser } from '@/components/current-user';
import { buttonClass, inputClass, labelClass, primaryButtonClass } from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import {
  filterLogicProblem,
  listViewBody,
  listViewFieldChoices,
  listViewForm,
  type ListViewForm,
} from '@/lib/list-view';
import { listViewsPath } from '@/lib/record-list';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';
import { ColumnEditor } from './column-editor';
import { FilterEditor } from './filter-editor';

type Props = {
  describe: RecordObjectDescribe;
  /** null = a new view. */
  view: ListView | null;
  onClose: () => void;
  onSaved: (view: ListView) => void;
};

/** New / edit list view: name, sharing (admins), filter, columns, order and Kanban fields. */
export function ListViewDialog({ describe, view, onClose, onSaved }: Props) {
  const t = useTranslations('ListView');
  const tCommon = useTranslations('Common');
  const tForm = useTranslations('RecordForm');
  const locale = useLocale();
  const me = useCurrentUser();
  const id = useId();
  const choices = useMemo(() => listViewFieldChoices(describe.fields), [describe.fields]);
  const [start] = useState(() => listViewForm(view, describe));
  const [form, setForm] = useState(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const logicProblem = filterLogicProblem(form, locale);
  const dirty = JSON.stringify(form) !== JSON.stringify(start);
  useUnsavedChangesGuard(dirty, tForm('discardConfirm'));

  const change = (next: Partial<ListViewForm>) => {
    setForm((f) => ({ ...f, ...next }));
    setErrors({});
  };

  function close() {
    if (pending || (dirty && !window.confirm(tForm('discardConfirm')))) return;
    onClose();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // React bubbles submits of nested portals; nothing to send twice.
    event.stopPropagation();
    if (pending) return;
    if (form.name.trim() === '') {
      setErrors({ name: tForm('errors.FIELD_REQUIRED') });
      return;
    }
    if (form.conditions.some((c) => c.field === '')) {
      setFormError(t('chooseEveryField'));
      return;
    }
    if (logicProblem) return;
    setPending(true);
    setFormError(null);
    const path = listViewsPath(describe.apiName);
    const body = listViewBody(form, describe.fields);
    const result = view
      ? await apiRequest<ListView>('PUT', `${path}/${view.id}`, { locale, body })
      : await apiRequest<ListView>('POST', path, { locale, body });
    setPending(false);
    if (result.ok) return onSaved(result.data);
    setErrors(result.error.fieldErrors);
    setFormError(
      result.error.code === 'NETWORK'
        ? tCommon('networkError')
        : (result.error.message ?? tCommon('unknownError')),
    );
  }

  const fieldSelect = (
    key: 'sortField' | 'groupBy' | 'sumField',
    label: string,
    options: typeof describe.fields,
    blank: string,
  ) => (
    <div className={`${labelClass} flex-[1_1_12rem]`}>
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <select
        id={`${id}-${key}`}
        className={inputClass}
        value={form[key]}
        disabled={pending}
        onChange={(e) => change({ [key]: e.target.value })}
      >
        <option value="">{blank}</option>
        {options.map((f) => (
          <option key={f.apiName} value={f.apiName}>
            {localizedLabel(f, locale)}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="gap-0 p-0 sm:max-w-[760px]"
        closeLabel={tCommon('close')}
        onEscapeKeyDown={(e) => dragging && e.preventDefault()}
        onInteractOutside={(e) => (dirty || pending) && e.preventDefault()}
        data-testid="list-view-dialog"
      >
        <form onSubmit={onSubmit} noValidate>
          <DialogHeader className="border-b border-[#E5E5E5] px-5 py-4 pr-12">
            <DialogTitle className="text-lg font-bold">
              {view ? t('editTitle') : t('newTitle')}
            </DialogTitle>
            <DialogDescription className="text-[13px]">{t('dialogHint')}</DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[68vh] flex-col gap-5 overflow-y-auto p-5">
            {formError && (
              <p
                role="alert"
                className="m-0 rounded-md bg-[#FEF2F2] px-3 py-2.5 text-[13px] text-[#B91C1C]"
              >
                {formError}
              </p>
            )}
            <div className={labelClass}>
              <label htmlFor={`${id}-name`}>{t('name')}</label>
              <input
                id={`${id}-name`}
                className={inputClass}
                value={form.name}
                maxLength={LIST_VIEW_LIMITS.nameMaxLength}
                disabled={pending}
                autoComplete="off"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? `${id}-name-error` : undefined}
                onChange={(e) => change({ name: e.target.value })}
              />
              {errors.name && (
                <p id={`${id}-name-error`} className="m-0 text-xs text-destructive">
                  {errors.name}
                </p>
              )}
            </div>
            {me?.isAdmin && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={form.shared}
                  disabled={pending}
                  onChange={(e) => change({ shared: e.target.checked })}
                />
                {t('share')}
              </label>
            )}
            <Section title={t('filter')}>
              <FilterEditor
                conditions={form.conditions}
                logic={form.logic}
                choices={choices.filter}
                disabled={pending}
                errors={errors}
                logicProblem={logicProblem}
                onChange={change}
              />
            </Section>
            <Section title={t('columns')}>
              <ColumnEditor
                columns={form.columns}
                choices={choices.column}
                disabled={pending}
                onChange={(columns) => change({ columns })}
                onDragging={setDragging}
              />
            </Section>
            <Section title={t('order')}>
              <div className="flex flex-wrap gap-3">
                {fieldSelect('sortField', t('sortField'), choices.sort, t('newestFirst'))}
                <div className={`${labelClass} flex-[1_1_12rem]`}>
                  <label htmlFor={`${id}-dir`}>{t('sortDir')}</label>
                  <select
                    id={`${id}-dir`}
                    className={inputClass}
                    value={form.sortDir}
                    disabled={pending || !form.sortField}
                    onChange={(e) => change({ sortDir: e.target.value as 'asc' | 'desc' })}
                  >
                    <option value="asc">{t('asc')}</option>
                    <option value="desc">{t('desc')}</option>
                  </select>
                </div>
              </div>
            </Section>
            {choices.group.length > 0 && (
              <Section title={t('kanban')}>
                <div className="flex flex-wrap gap-3">
                  {fieldSelect('groupBy', t('groupBy'), choices.group, t('automatic'))}
                  {fieldSelect('sumField', t('sumField'), choices.sum, t('automatic'))}
                </div>
              </Section>
            )}
          </div>
          <DialogFooter className="mx-0 mb-0 rounded-b-xl border-[#E5E5E5] bg-[#FAFAF9] px-5 py-3.5">
            <button type="button" className={buttonClass} disabled={pending} onClick={close}>
              {tCommon('cancel')}
            </button>
            <button type="submit" className={primaryButtonClass} disabled={pending}>
              {pending ? tCommon('saving') : tCommon('save')}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-sm font-bold">{title}</h3>
      {children}
    </section>
  );
}
