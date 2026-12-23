'use client';

import type { FieldSummary, FormulaCheckResponse } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiRequest } from '@/lib/api-error';
import {
  FORMULA_OPERATORS,
  type FormulaReturnTypeKey,
  insertAtCursor,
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

/**
 * Formula editor of the wizard: Insert Field and operator buttons insert at
 * the cursor (replacing the selection), and Check Syntax runs the shared
 * formula engine on the API (fields of the object, return type, cycles).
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
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<SyntaxResult>(null);

  /** Inserts at the editor's cursor (its selection is kept while other controls have focus). */
  function insert(token: string) {
    const el = editor.current;
    const { text, cursor } = insertAtCursor(value, el?.selectionStart, el?.selectionEnd, token);
    onChange(text);
    setResult(null);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(cursor, cursor);
    });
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

  return (
    <div className="col-span-full flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <FormField id={`${ids}-insert`} label={t('insertField')} className="flex-[1_1_240px]">
          {(props) => (
            <Select value={fieldToInsert} onValueChange={setFieldToInsert}>
              <SelectTrigger {...props} className={selectTriggerClass}>
                <SelectValue placeholder={t('select')} />
              </SelectTrigger>
              <SelectContent>
                {fields.map((f) => (
                  <SelectItem key={f.apiName} value={f.apiName}>
                    {localizedLabel(f, locale)} ({f.apiName})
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
          onClick={() => insert(fieldToInsert)}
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
