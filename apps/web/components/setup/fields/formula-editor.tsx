'use client';

import type { FieldSummary, FormulaCheckResponse, FormulaPickerObject } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type MouseEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiRequest } from '@/lib/api-error';
import {
  FORMULA_MAX_RELATIONSHIP_DEPTH,
  FORMULA_OPERATORS,
  formulaFieldPath,
  type FormulaReturnTypeKey,
  hasCrossObjectReference,
  insertIntoEditor,
  operatorToken,
} from '@/lib/field-form';
import { localizedLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { buttonClass, inputClass, selectTriggerClass } from '../styles';
import { FormField } from './form-controls';

type Props = {
  objectApiName: string;
  /** API name of the formula field (with __c) for the circular reference check; null when unknown. */
  fieldApiName: string | null;
  fields: FieldSummary[];
  value: string;
  returnType: FormulaReturnTypeKey;
  onChange: (formula: string) => void;
  error?: string;
  /** A formula error the API sent on save (shown like a Check Syntax result). */
  saveError: string | null;
};

type SyntaxResult = { ok: true } | { ok: false; message: string } | null;

/** One step of the Insert Field picker into a related object. */
type PickerStep = {
  relationshipName: string;
  object: { apiName: string; labelJa: string; labelEn: string };
};

/** Select values of relationship entries (field API names never contain ">"). */
const STEP_PREFIX = '>';

/** Keeps the focus (and so the caret) in the formula textarea when a button is pressed. */
function keepEditorFocus(e: MouseEvent<HTMLButtonElement>) {
  e.preventDefault();
}

/**
 * Formula editor of the wizard: Insert Field and operator buttons insert at
 * the cursor (replacing the selection), and Check Syntax runs the shared
 * formula engine on the API (fields of the object, return type, cycles).
 * The Insert Field picker steps into related objects through lookups /
 * master-details ("会社 >"), up to 5 levels, and inserts the path
 * (`Company__r.Owner__r.Name`). A formula reading related records shows a
 * warning: those values are visible to everyone who can see the formula.
 */
export function FormulaEditor({
  objectApiName,
  fieldApiName,
  fields,
  value,
  returnType,
  onChange,
  error,
  saveError,
}: Props) {
  const t = useTranslations('FieldWizard');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const ids = useId();
  const editor = useRef<HTMLTextAreaElement>(null);
  const [fieldToInsert, setFieldToInsert] = useState('');
  const [steps, setSteps] = useState<PickerStep[]>([]);
  /** Picker data by object API name (missing while loading). */
  const [objects, setObjects] = useState<Record<string, FormulaPickerObject>>({});
  const currentObject = steps.at(-1)?.object.apiName ?? objectApiName;
  const current = objects[currentObject];

  /** Objects requested already (each is fetched once). */
  const requested = useRef(new Set<string>());
  useEffect(() => {
    if (requested.current.has(currentObject)) return;
    requested.current.add(currentObject);
    void apiRequest<FormulaPickerObject>(
      'GET',
      `/metadata/formula/fields/${encodeURIComponent(currentObject)}`,
      { locale },
    ).then((res) => {
      if (res.ok) setObjects((o) => ({ ...o, [currentObject]: res.data }));
      // Ask again next time when it failed.
      else requested.current.delete(currentObject);
    });
  }, [currentObject, locale]);

  /** Fields offered at this level: the object's own list at the top, the API's below. */
  const levelFields =
    steps.length === 0
      ? fields.map((f) => ({ apiName: f.apiName, labelJa: f.labelJa, labelEn: f.labelEn }))
      : (current?.fields ?? []);
  const relationships =
    steps.length < FORMULA_MAX_RELATIONSHIP_DEPTH
      ? (current?.fields ?? []).filter((f) => f.relationshipName && f.relatedObject)
      : [];

  function choose(value: string) {
    if (!value.startsWith(STEP_PREFIX)) {
      setFieldToInsert(value);
      return;
    }
    const rel = relationships.find((f) => f.relationshipName === value.slice(STEP_PREFIX.length));
    if (rel?.relationshipName && rel.relatedObject) {
      setSteps((s) => [
        ...s,
        { relationshipName: rel.relationshipName!, object: rel.relatedObject! },
      ]);
    }
    setFieldToInsert('');
  }

  function backTo(level: number) {
    setSteps((s) => s.slice(0, level));
    setFieldToInsert('');
  }
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<SyntaxResult>(null);
  /** Caret to restore once the inserted text is in the textarea. */
  const pendingCaret = useRef<{ text: string; cursor: number } | null>(null);

  // Runs right after React writes the new value into the textarea, in the
  // same task as the click (no requestAnimationFrame: a late frame would move
  // the caret back after the user, or a test, had already moved it).
  useLayoutEffect(() => {
    const el = editor.current;
    const pending = pendingCaret.current;
    if (!el || !pending || el.value !== pending.text) return;
    pendingCaret.current = null;
    el.focus();
    el.setSelectionRange(pending.cursor, pending.cursor);
  }, [value]);

  /**
   * Inserts at the caret the textarea has now (read at click time), replacing
   * the selection; the caret then goes after the inserted text.
   */
  function insert(token: string) {
    const el = editor.current;
    const next = insertIntoEditor(el, value, token);
    pendingCaret.current = next;
    onChange(next.text);
    setResult(null);
  }

  async function checkSyntax() {
    setChecking(true);
    const res = await apiRequest<FormulaCheckResponse>('POST', '/metadata/formula/check', {
      locale,
      body: {
        objectApiName,
        formula: value,
        returnType,
        ...(fieldApiName ? { fieldApiName } : {}),
      },
    });
    setChecking(false);
    if (!res.ok) {
      setResult({
        ok: false,
        message:
          res.error.code === 'NETWORK'
            ? tCommon('networkError')
            : (res.error.message ?? tCommon('unknownError')),
      });
      return;
    }
    const data = res.data;
    setResult(
      data.ok
        ? { ok: true }
        : { ok: false, message: locale === 'en' ? data.error.message.en : data.error.message.ja },
    );
  }

  const shown: SyntaxResult = result ?? (saveError ? { ok: false, message: saveError } : null);
  const rootLabel = localizedLabel(
    objects[objectApiName] ?? { labelJa: objectApiName, labelEn: objectApiName },
    locale,
  );

  return (
    <div className="col-span-full flex flex-col gap-3">
      {steps.length > 0 && (
        <nav aria-label={t('insertFieldPath')} data-testid="formula-picker-path">
          <ol className="m-0 flex list-none flex-wrap items-center gap-1 p-0 text-[13px]">
            <li>
              <button
                type="button"
                className="text-primary hover:underline"
                onMouseDown={keepEditorFocus}
                onClick={() => backTo(0)}
              >
                {rootLabel}
              </button>
            </li>
            {steps.map((step, i) => (
              <li key={`${i}-${step.relationshipName}`} className="flex items-center gap-1">
                <span aria-hidden="true">›</span>
                {i === steps.length - 1 ? (
                  <span aria-current="location" className="font-semibold">
                    {localizedLabel(step.object, locale)} ({step.relationshipName})
                  </span>
                ) : (
                  <button
                    type="button"
                    className="text-primary hover:underline"
                    onMouseDown={keepEditorFocus}
                    onClick={() => backTo(i + 1)}
                  >
                    {localizedLabel(step.object, locale)} ({step.relationshipName})
                  </button>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <FormField id={`${ids}-insert`} label={t('insertField')} className="flex-[1_1_240px]">
          {(props) => (
            <Select value={fieldToInsert} onValueChange={choose}>
              <SelectTrigger {...props} className={selectTriggerClass}>
                <SelectValue placeholder={t('select')} />
              </SelectTrigger>
              <SelectContent>
                {levelFields.map((f) => (
                  <SelectItem key={f.apiName} value={f.apiName}>
                    {localizedLabel(f, locale)} ({f.apiName})
                  </SelectItem>
                ))}
                {relationships.map((f) => (
                  <SelectItem
                    key={`${STEP_PREFIX}${f.relationshipName}`}
                    value={`${STEP_PREFIX}${f.relationshipName}`}
                  >
                    {t('stepInto', {
                      object: localizedLabel(f.relatedObject!, locale),
                      name: f.relationshipName!,
                    })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
        <button
          type="button"
          className={cn(buttonClass, 'h-[38px]')}
          disabled={!fieldToInsert}
          onMouseDown={keepEditorFocus}
          onClick={() =>
            insert(
              formulaFieldPath(
                steps.map((s) => s.relationshipName),
                fieldToInsert,
              ),
            )
          }
        >
          {t('insert')}
        </button>
      </div>

      <div role="group" aria-label={t('operators')} className="flex flex-wrap gap-1.5">
        {FORMULA_OPERATORS.map((op) => (
          <button
            key={op}
            type="button"
            className={cn(buttonClass, 'h-[30px] px-2.5 font-mono')}
            aria-label={t('insertOperator', { op })}
            onMouseDown={keepEditorFocus}
            onClick={() => insert(operatorToken(op))}
          >
            {op}
          </button>
        ))}
      </div>

      <FormField
        id={`${ids}-formula`}
        label={t('formula')}
        required
        error={error}
        errorTestId="error-formula"
        hint={t('formulaHint')}
      >
        {(props) => (
          <textarea
            {...props}
            ref={editor}
            className={cn(inputClass, 'h-28 py-2 font-mono')}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              setResult(null);
            }}
            placeholder={t('formulaPlaceholder')}
            spellCheck={false}
          />
        )}
      </FormField>

      {hasCrossObjectReference(value) && (
        <p
          role="note"
          data-testid="formula-cross-object-warning"
          className="m-0 rounded-md border border-[#FE9339] bg-[#FEF1E6] px-3 py-2 text-[13px] text-[#3E3E3C]"
        >
          {t('crossObjectWarning')}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          className={buttonClass}
          onClick={checkSyntax}
          disabled={checking || value.trim() === ''}
        >
          {checking ? t('checking') : t('checkSyntax')}
        </button>
        <p
          className={cn(
            'm-0 text-[13px] font-semibold',
            shown?.ok ? 'text-[#2E844A]' : 'text-destructive',
          )}
          role="status"
          aria-live="polite"
          data-testid="syntax-result"
        >
          {shown ? (shown.ok ? t('syntaxOk') : shown.message) : ''}
        </p>
      </div>
    </div>
  );
}
