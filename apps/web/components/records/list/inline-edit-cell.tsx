'use client';

import type { RecordDescribeField, RecordDetail, RecordObjectDescribe } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { smallButtonClass } from '@/components/setup/styles';
import { PencilIcon } from '@/components/ui/icons';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import {
  buildRecordData,
  editRecordStart,
  formValueChanged,
  isInlineEditable,
  type FormValue,
  validateForm,
} from '@/lib/record-form';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';
import { FIELD_INPUTS } from '../form/field-inputs';
import { RecordCell } from '../record-cell';

type Props = {
  describe: RecordObjectDescribe;
  record: RecordDetail;
  field: RecordDescribeField;
  onSaved: (record: RecordDetail) => void;
};

/**
 * A cell of the list, editable in place where the field allows it:
 * double-click, F2 or the pencil opens it; Enter or 保存 saves, Esc cancels.
 * Same inputs and rules as the record form.
 */
export function InlineEditCell({ describe, record, field, onSaved }: Props) {
  const t = useTranslations('InlineEdit');
  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const pencilRef = useRef<HTMLButtonElement>(null);
  const content = <RecordCell objectApiName={describe.apiName} record={record} field={field} />;
  if (!isInlineEditable(field, describe, record)) return content;

  if (editing) {
    return (
      <CellEditor
        describe={describe}
        record={record}
        field={field}
        onSaved={onSaved}
        onClose={() => {
          setEditing(false);
          // Back to where the keyboard was, once the pencil is there again.
          setTimeout(() => pencilRef.current?.focus(), 0);
        }}
      />
    );
  }
  const names = { field: localizedLabel(field, locale), name: record.name };
  return (
    <div
      className="group/cell flex min-h-6 items-center gap-1"
      onDoubleClick={() => setEditing(true)}
      onKeyDown={(e) => {
        if (e.key !== 'F2') return;
        e.preventDefault();
        setEditing(true);
      }}
    >
      <div className="min-w-0 flex-1">{content}</div>
      <button
        ref={pencilRef}
        type="button"
        className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 group-hover/cell:opacity-100 hover:bg-muted focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:opacity-100"
        aria-label={t('edit', names)}
        onClick={() => setEditing(true)}
      >
        <PencilIcon className="size-3.5" />
      </button>
    </div>
  );
}

function CellEditor({
  describe,
  record,
  field,
  onSaved,
  onClose,
}: Props & { onClose: () => void }) {
  const t = useTranslations('InlineEdit');
  const tForm = useTranslations('RecordForm');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [start] = useState(() => editRecordStart([field], record));
  const [value, setValue] = useState<FormValue>(start.values[field.apiName] ?? null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  useUnsavedChangesGuard(
    formValueChanged(value, start.values[field.apiName]),
    tForm('discardConfirm'),
  );

  useEffect(() => {
    const input = ref.current?.querySelector<HTMLElement>('input, select, textarea');
    input?.focus();
    if (input instanceof HTMLInputElement && input.type === 'text') input.select();
  }, []);

  async function save() {
    if (pendingRef.current) return;
    const input = {
      describe,
      fields: [field],
      mode: 'edit',
      start,
      values: { [field.apiName]: value },
    } as const;
    const issue = validateForm(input)[field.apiName];
    if (issue) {
      setError(
        tForm(`errors.${issue.code}`, issue.code === 'FIELD_REQUIRED' ? {} : (issue.params ?? {})),
      );
      return;
    }
    const data = buildRecordData(input);
    if (Object.keys(data).length === 0) return onClose();
    pendingRef.current = true;
    setPending(true);
    setError(null);
    const result = await apiRequest<RecordDetail>(
      'PATCH',
      `/records/${encodeURIComponent(describe.apiName)}/${encodeURIComponent(record.id)}?locale=${encodeURIComponent(locale)}`,
      { locale, body: { data } },
    );
    pendingRef.current = false;
    setPending(false);
    if (result.ok) {
      onSaved(result.data);
      onClose();
      return;
    }
    setError(
      result.error.code === 'NETWORK'
        ? tCommon('networkError')
        : (result.error.fieldErrors[`data.${field.apiName}`] ??
            result.error.message ??
            tCommon('unknownError')),
    );
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // Enter / Esc of a Japanese IME confirm or cancel the conversion, not the cell.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const target = e.target as HTMLElement;
    // An open lookup list handles its own keys.
    if (target.getAttribute('aria-expanded') === 'true') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!pendingRef.current) onClose();
    } else if (
      e.key === 'Enter' &&
      target.tagName !== 'BUTTON' &&
      (target.tagName !== 'TEXTAREA' || e.ctrlKey || e.metaKey)
    ) {
      e.preventDefault();
      void save();
    }
  }

  const Input = FIELD_INPUTS[field.type];
  if (!Input) return null;
  const names = { field: localizedLabel(field, locale), name: record.name };
  return (
    <div
      ref={ref}
      className="flex min-w-48 flex-col gap-1.5 font-normal"
      data-testid="inline-editor"
      onKeyDown={onKeyDown}
    >
      <label id={`${id}-label`} htmlFor={`${id}-input`} className="sr-only">
        {t('edit', names)}
      </label>
      <Input
        field={field}
        value={value}
        onChange={(v) => {
          setValue(v);
          setError(null);
        }}
        id={`${id}-input`}
        labelId={`${id}-label`}
        disabled={pending}
        invalid={error !== null}
        describedBy={error ? `${id}-error` : undefined}
        mode="edit"
        stored={start.stored[field.apiName]}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="m-0 text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-1.5">
        <button
          type="button"
          className={smallButtonClass}
          disabled={pending}
          onClick={() => void save()}
        >
          {pending ? tCommon('saving') : tCommon('save')}
        </button>
        <button type="button" className={smallButtonClass} disabled={pending} onClick={onClose}>
          {tCommon('cancel')}
        </button>
      </div>
    </div>
  );
}
