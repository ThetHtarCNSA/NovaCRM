'use client';

import { formatUserName, type RecordDetail, type RecordObjectDescribe } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useCurrentUser } from '@/components/current-user';
import { buttonClass, labelClass, primaryButtonClass } from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import {
  blankFormValue,
  buildRecordData,
  editRecordStart,
  type FormIssue,
  type FormParent,
  type FormStart,
  type FormValue,
  type FormValues,
  formFields,
  formValueChanged,
  isEditable,
  isMasterLocked,
  isWideField,
  newRecordStart,
  splitServerErrors,
  validateForm,
  withParent,
} from '@/lib/record-form';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';
import { HelpTip } from '../help-tip';
import { FIELD_INPUTS, GROUP_INPUT_TYPES } from './field-inputs';

type Props = {
  describe: RecordObjectDescribe;
  /** The record to edit; null: a new record. */
  recordId: string | null;
  /** New record from a related list: the parent already filled in. */
  parent?: FormParent | null;
  onClose: () => void;
  /** After 保存 (not after 保存して新規, which keeps the dialog open). */
  onSaved: (record: RecordDetail, created: boolean) => void;
  /** After 保存して新規: a record was created and the dialog is still open. */
  onCreatedMore?: () => void;
};

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready' };

const recordsPath = (objectApiName: string, id?: string) =>
  `/records/${encodeURIComponent(objectApiName)}${id ? `/${encodeURIComponent(id)}` : ''}`;

/**
 * Create / Edit modal (prototype "Create/Edit modal"), generated from the
 * page layout and field metadata of GET /records/:object/describe: one input
 * per field type (field-inputs.tsx), required mark, help tooltip, FLS
 * read-only fields disabled. Values are checked with the shared rules before
 * sending; the API's field errors are shown under each input.
 */
export function RecordFormDialog({
  describe,
  recordId,
  parent = null,
  onClose,
  onSaved,
  onCreatedMore,
}: Props) {
  const t = useTranslations('RecordForm');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const ids = useId();
  const mode = recordId === null ? 'create' : 'edit';
  const fields = useMemo(() => formFields(describe), [describe]);
  const me = useCurrentUser();
  /** Shown as the owner of a new record: the current user, or (detail records) the master's owner. */
  const newOwner = describe.ownerFollowsMaster
    ? { id: '', name: t('ownerFromMaster') }
    : me && { id: me.id, name: formatUserName(me, locale === 'en' ? 'en' : 'ja') };

  const [load, setLoad] = useState<Load>(() =>
    mode === 'create' ? { state: 'ready' } : { state: 'loading' },
  );
  const [start, setStart] = useState<FormStart>(() => newRecordStart(fields, parent, newOwner));
  const [values, setValues] = useState<FormValues>(() => start.values);
  // Remounts the inputs (e.g. the rich text editor) when the form is reset.
  const [formKey, setFormKey] = useState(0);
  const [issues, setIssues] = useState<Record<string, FormIssue>>({});
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (recordId === null) return;
    let stale = false;
    void apiRequest<RecordDetail>(
      'GET',
      `${recordsPath(describe.apiName, recordId)}?locale=${encodeURIComponent(locale)}`,
      { locale },
    ).then((result) => {
      if (stale) return;
      if (!result.ok) {
        setLoad({
          state: 'error',
          message:
            result.error.code === 'NETWORK'
              ? tCommon('networkError')
              : (result.error.message ?? tCommon('unknownError')),
        });
        return;
      }
      const loaded = editRecordStart(fields, result.data);
      setStart(loaded);
      setValues(loaded.values);
      setLoad({ state: 'ready' });
    });
    return () => {
      stale = true;
    };
  }, [describe.apiName, recordId, fields, locale, tCommon]);

  const dirty =
    load.state === 'ready' &&
    fields.some((f) => formValueChanged(values[f.apiName], start.values[f.apiName]));
  useUnsavedChangesGuard(dirty, t('discardConfirm'));

  function setValue(apiName: string, value: FormValue) {
    // Inputs may report the value they already have (e.g. an editor normalising on mount).
    if (!formValueChanged(values[apiName], value)) return;
    setValues((v) => ({ ...v, [apiName]: value }));
    setNotice(null);
    if (issues[apiName]) setIssues(({ [apiName]: _, ...rest }) => rest);
    if (serverErrors[apiName]) setServerErrors(({ [apiName]: _, ...rest }) => rest);
  }

  function requestClose() {
    if (pendingRef.current) return;
    if (dirty && !window.confirm(t('discardConfirm'))) return;
    onClose();
  }

  function focusFirstError() {
    // After React has rendered the messages.
    setTimeout(() => {
      bodyRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }, 0);
  }

  async function save(andNew: boolean) {
    // The ref blocks a second click before React re-renders the disabled buttons.
    if (pendingRef.current || load.state !== 'ready') return;
    setFormError(null);
    setNotice(null);
    setServerErrors({});
    const input = { describe, fields, mode, start, values } as const;
    const found = validateForm(input);
    setIssues(found);
    if (Object.keys(found).length > 0) {
      setFormError(t('fixErrors'));
      focusFirstError();
      return;
    }
    const data =
      mode === 'create'
        ? withParent(buildRecordData(input), fields, parent)
        : buildRecordData(input);
    if (mode === 'edit' && Object.keys(data).length === 0) {
      onClose();
      return;
    }

    pendingRef.current = true;
    setPending(true);
    const result = await apiRequest<RecordDetail>(
      mode === 'create' ? 'POST' : 'PATCH',
      `${recordsPath(describe.apiName, recordId ?? undefined)}?locale=${encodeURIComponent(locale)}`,
      { locale, body: { data } },
    );
    pendingRef.current = false;
    setPending(false);

    if (!result.ok) {
      const { byField, other } = splitServerErrors(result.error.fieldErrors);
      setServerErrors(byField);
      setFormError(
        result.error.code === 'NETWORK'
          ? tCommon('networkError')
          : [result.error.message ?? tCommon('unknownError'), ...other].join(' '),
      );
      if (Object.keys(byField).length > 0) focusFirstError();
      return;
    }
    if (andNew) {
      const fresh = newRecordStart(fields, parent, newOwner);
      setStart(fresh);
      setValues(fresh.values);
      setIssues({});
      setFormKey((k) => k + 1);
      setNotice(t('createdNotice', { name: result.data.name }));
      bodyRef.current?.scrollTo({ top: 0 });
      onCreatedMore?.();
      return;
    }
    onSaved(result.data, mode === 'create');
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(false);
  }

  const objectLabel = localizedLabel(describe, locale);
  const title =
    mode === 'create'
      ? t('newTitle', { object: objectLabel })
      : t('editTitle', { object: objectLabel });

  function issueText(issue: FormIssue): string {
    return t(`errors.${issue.code}`, issue.code === 'FIELD_REQUIRED' ? {} : (issue.params ?? {}));
  }

  return (
    <Dialog open onOpenChange={(open) => !open && requestClose()}>
      <DialogContent
        className="gap-0 p-0 sm:max-w-[840px]"
        closeLabel={tCommon('close')}
        onEscapeKeyDown={(e) => {
          // Esc in an open lookup list closes the list, not the dialog.
          const target = e.target as HTMLElement | null;
          if (target?.getAttribute('aria-expanded') === 'true') e.preventDefault();
        }}
        onInteractOutside={(e) => {
          // Outside clicks never close a form with changes (Esc and × ask first).
          if (dirty || pending) e.preventDefault();
        }}
        data-testid="record-form"
      >
        <form onSubmit={onSubmit} noValidate>
          <DialogHeader className="border-b border-[#E5E5E5] px-5 py-4">
            <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              <span aria-hidden="true" className="text-destructive">
                *
              </span>{' '}
              {t('requiredLegend')}
            </DialogDescription>
          </DialogHeader>

          <div ref={bodyRef} className="max-h-[68vh] overflow-y-auto p-5">
            {load.state === 'loading' && (
              <p className="py-8 text-center text-sm text-muted-foreground">{t('loading')}</p>
            )}
            {load.state === 'error' && (
              <p
                role="alert"
                className="rounded-md bg-[#FEF2F2] px-3 py-2.5 text-[13px] text-[#B91C1C]"
              >
                {load.message}
              </p>
            )}
            {notice && (
              <p
                role="status"
                data-testid="record-form-notice"
                className="mb-3.5 rounded-md bg-[#ECFDF3] px-3 py-2.5 text-[13px] text-[#166534]"
              >
                {notice}
              </p>
            )}
            {formError && (
              <p
                role="alert"
                data-testid="record-form-error"
                className="mb-3.5 rounded-md bg-[#FEF2F2] px-3 py-2.5 text-[13px] text-[#B91C1C]"
              >
                {formError}
              </p>
            )}
            {load.state === 'ready' && (
              <div key={formKey} className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                {fields.map((field) => {
                  const Input = FIELD_INPUTS[field.type];
                  if (!Input) return null;
                  const base = `${ids}-${field.apiName}`;
                  const id = `${base}-input`;
                  const labelId = `${base}-label`;
                  const helpId = `${base}-help`;
                  const errorId = `${base}-error`;
                  const lockedId = `${base}-locked`;
                  const issue = issues[field.apiName];
                  const error = issue ? issueText(issue) : serverErrors[field.apiName];
                  const stored = start.stored[field.apiName];
                  const editable = isEditable(
                    field,
                    describe,
                    mode === 'edit' ? stored : undefined,
                  );
                  const masterLocked = mode === 'edit' && isMasterLocked(field, stored);
                  const label = localizedLabel(field, locale);
                  const group = GROUP_INPUT_TYPES.includes(field.type);
                  const describedBy =
                    [
                      field.helpText ? helpId : null,
                      masterLocked ? lockedId : null,
                      error ? errorId : null,
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined;
                  return (
                    <div
                      key={field.apiName}
                      className={`${labelClass} ${isWideField(field) ? 'sm:col-span-2' : ''}`}
                      data-testid={`form-field-${field.apiName}`}
                    >
                      <div className="flex items-center gap-1">
                        {group ? (
                          <span id={labelId}>{label}</span>
                        ) : (
                          <label id={labelId} htmlFor={id}>
                            {label}
                          </label>
                        )}
                        {field.required && editable && (
                          <span className="text-destructive">
                            <span aria-hidden="true">*</span>
                            <span className="sr-only">{t('required')}</span>
                          </span>
                        )}
                        {field.helpText && <HelpTip id={helpId} text={field.helpText} />}
                      </div>
                      <Input
                        field={field}
                        value={values[field.apiName] ?? blankFormValue(field.type)}
                        onChange={(v) => setValue(field.apiName, v)}
                        id={id}
                        labelId={labelId}
                        disabled={!editable || pending}
                        invalid={Boolean(error)}
                        describedBy={describedBy}
                        mode={mode}
                        stored={stored}
                      />
                      {masterLocked && (
                        <p id={lockedId} className="text-xs text-muted-foreground">
                          {t('masterLocked')}
                        </p>
                      )}
                      {error && (
                        <p id={errorId} className="text-xs text-destructive">
                          {error}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-[#E5E5E5] bg-[#FAFAF9] px-5 py-3">
            <button type="button" className={buttonClass} onClick={requestClose} disabled={pending}>
              {tCommon('cancel')}
            </button>
            {mode === 'create' && (
              <button
                type="button"
                className={buttonClass}
                disabled={pending || load.state !== 'ready'}
                onClick={() => void save(true)}
              >
                {t('saveAndNew')}
              </button>
            )}
            <button
              type="submit"
              className={primaryButtonClass}
              disabled={pending || load.state !== 'ready'}
            >
              {pending ? tCommon('saving') : tCommon('save')}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
