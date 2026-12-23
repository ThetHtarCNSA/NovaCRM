'use client';

import {
  FIELD_LIMITS,
  type FieldTypeKey,
  looksMaskedValue,
  RECORD_VALUE_LIMITS,
  type RecordDescribeField,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import type { ComponentType } from 'react';
import { inputClass } from '@/components/setup/styles';
import {
  type FormMode,
  type FormValue,
  type GeoFormValue,
  type LookupFormValue,
  normalizeNumberInput,
  picklistOptions,
} from '@/lib/record-form';
import { LookupInput } from './lookup-input';
import { RichTextInput } from './rich-text-input';

/** What every field input gets from the form. */
export interface FieldInputProps {
  field: RecordDescribeField;
  value: FormValue;
  onChange: (value: FormValue) => void;
  /** id of the input (the label points at it). */
  id: string;
  /** id of the label (for inputs that are not form controls). */
  labelId: string;
  disabled: boolean;
  invalid: boolean;
  /** ids of the help / error texts. */
  describedBy: string | undefined;
  mode: FormMode;
  /** The value the record has now (edit), for inactive picklist values. */
  stored: unknown;
}

export type FieldInput = ComponentType<FieldInputProps>;

const text = (value: FormValue) => (typeof value === 'string' ? value : '');

const common = (p: FieldInputProps) => ({
  id: p.id,
  disabled: p.disabled,
  'aria-invalid': p.invalid || undefined,
  'aria-describedby': p.describedBy,
  'aria-required': p.field.required || undefined,
});

/** Max characters of the input, where the type has one. */
function maxLengthOf(field: RecordDescribeField): number | undefined {
  switch (field.type) {
    case 'text':
    case 'encrypted_text':
    case 'long_text_area':
    case 'rich_text_area':
      return field.length ?? undefined;
    case 'text_area':
      return FIELD_LIMITS.textAreaMaxLength;
    case 'email':
      return RECORD_VALUE_LIMITS.emailMaxLength;
    case 'phone':
      return RECORD_VALUE_LIMITS.phoneMaxLength;
    case 'url':
      return RECORD_VALUE_LIMITS.urlMaxLength;
    default:
      return undefined;
  }
}

function makeTextInput(type: 'text' | 'email' | 'tel' | 'url'): FieldInput {
  function TextInput(p: FieldInputProps) {
    return (
      <input
        {...common(p)}
        type={type}
        className={inputClass}
        value={text(p.value)}
        maxLength={maxLengthOf(p.field)}
        autoComplete="off"
        onChange={(e) => p.onChange(e.target.value)}
      />
    );
  }
  return TextInput;
}

function EncryptedInput(p: FieldInputProps) {
  const t = useTranslations('RecordForm');
  // A masked value (no permission to read it) is kept unless the user types a new one.
  const masked =
    p.mode === 'edit' && typeof p.stored === 'string' && looksMaskedValue(p.stored, p.field.config);
  return (
    <>
      <input
        {...common(p)}
        type="text"
        className={inputClass}
        value={text(p.value)}
        maxLength={maxLengthOf(p.field)}
        autoComplete="off"
        spellCheck={false}
        onFocus={(e) => masked && p.value === p.stored && e.currentTarget.select()}
        onChange={(e) => p.onChange(e.target.value)}
      />
      {masked && <p className="text-xs text-muted-foreground">{t('encryptedHint')}</p>}
    </>
  );
}

function TextAreaInput(p: FieldInputProps) {
  const rows = p.field.visibleLines ?? (p.field.type === 'text_area' ? 3 : 5);
  return (
    <textarea
      {...common(p)}
      className={`${inputClass} h-auto py-2 leading-relaxed`}
      rows={rows}
      value={text(p.value)}
      maxLength={maxLengthOf(p.field)}
      onChange={(e) => p.onChange(e.target.value)}
    />
  );
}

/** Number / currency / percent: text + decimal keyboard; full-width input is normalised on blur. */
function DecimalInput(p: FieldInputProps) {
  const prefix = p.field.type === 'currency' ? '¥' : null;
  const suffix = p.field.type === 'percent' ? '%' : null;
  return (
    <div className="relative flex items-center">
      {prefix && (
        <span aria-hidden="true" className="pointer-events-none absolute left-2.5 text-sm">
          {prefix}
        </span>
      )}
      <input
        {...common(p)}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        className={`${inputClass} text-right ${prefix ? 'pl-6' : ''} ${suffix ? 'pr-7' : ''}`}
        value={text(p.value)}
        onChange={(e) => p.onChange(e.target.value)}
        onBlur={(e) => {
          const normalized = normalizeNumberInput(e.target.value);
          if (normalized !== e.target.value) p.onChange(normalized);
        }}
      />
      {suffix && (
        <span aria-hidden="true" className="pointer-events-none absolute right-2.5 text-sm">
          {suffix}
        </span>
      )}
    </div>
  );
}

function makeDateInput(type: 'date' | 'datetime-local' | 'time'): FieldInput {
  function DateInput(p: FieldInputProps) {
    return (
      <input
        {...common(p)}
        type={type}
        className={inputClass}
        // Seconds only when the stored time has them.
        step={type === 'time' && text(p.value).length > 5 ? 1 : undefined}
        value={text(p.value)}
        onChange={(e) => p.onChange(e.target.value)}
      />
    );
  }
  return DateInput;
}

function CheckboxInput(p: FieldInputProps) {
  return (
    <div className="flex h-[38px] items-center">
      <input
        {...common(p)}
        type="checkbox"
        className="size-4 accent-primary"
        checked={p.value === true}
        onChange={(e) => p.onChange(e.target.checked)}
      />
    </div>
  );
}

function PicklistInput(p: FieldInputProps) {
  const t = useTranslations('RecordForm');
  const locale = useLocale();
  const options = picklistOptions(p.field, locale, p.mode === 'edit' ? p.stored : undefined);
  return (
    <select
      {...common(p)}
      className={inputClass}
      value={text(p.value)}
      onChange={(e) => p.onChange(e.target.value)}
    >
      <option value="">{t('none')}</option>
      {options.map((o) => (
        <option key={o.apiName} value={o.apiName}>
          {o.inactive ? t('inactiveOption', { label: o.label }) : o.label}
        </option>
      ))}
    </select>
  );
}

function MultiPicklistInput(p: FieldInputProps) {
  const t = useTranslations('RecordForm');
  const locale = useLocale();
  const options = picklistOptions(p.field, locale, p.mode === 'edit' ? p.stored : undefined);
  const chosen = Array.isArray(p.value) ? p.value : [];
  const lines = p.field.visibleLines ?? 4;
  const toggle = (apiName: string, on: boolean) =>
    p.onChange(
      on ? [...chosen, apiName] : chosen.filter((v) => v.toLowerCase() !== apiName.toLowerCase()),
    );
  return (
    <div
      id={p.id}
      role="group"
      aria-labelledby={p.labelId}
      aria-describedby={p.describedBy}
      className={`overflow-y-auto rounded-md border bg-white px-2.5 py-1.5 ${p.invalid ? 'border-destructive' : 'border-[#A8A8A8]'}`}
      style={{ maxHeight: `${lines * 1.75 + 0.75}rem` }}
    >
      {options.length === 0 && <p className="py-1 text-sm text-muted-foreground">{t('none')}</p>}
      {options.map((o) => (
        <label key={o.apiName} className="flex h-7 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            disabled={p.disabled}
            aria-invalid={p.invalid || undefined}
            checked={chosen.includes(o.apiName)}
            onChange={(e) => toggle(o.apiName, e.target.checked)}
          />
          {o.inactive ? t('inactiveOption', { label: o.label }) : o.label}
        </label>
      ))}
    </div>
  );
}

function GeolocationInput(p: FieldInputProps) {
  const t = useTranslations('RecordForm');
  const geo = (p.value ?? { latitude: '', longitude: '' }) as GeoFormValue;
  const part = (key: keyof GeoFormValue, label: string) => (
    <label className="flex flex-1 flex-col gap-1 text-xs text-[#5C5C5C]">
      {label}
      <input
        id={key === 'latitude' ? p.id : `${p.id}-lng`}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        className={inputClass}
        disabled={p.disabled}
        aria-invalid={p.invalid || undefined}
        aria-describedby={p.describedBy}
        value={geo[key]}
        onChange={(e) => p.onChange({ ...geo, [key]: e.target.value })}
        onBlur={(e) => {
          const normalized = normalizeNumberInput(e.target.value);
          if (normalized !== e.target.value) p.onChange({ ...geo, [key]: normalized });
        }}
      />
    </label>
  );
  return (
    <div role="group" aria-labelledby={p.labelId} className="flex gap-2">
      {part('latitude', t('latitude'))}
      {part('longitude', t('longitude'))}
    </div>
  );
}

/** Auto Number: shown read-only; a new record gets its number when it is saved. */
function AutoNumberInput(p: FieldInputProps) {
  const t = useTranslations('RecordForm');
  const shown = text(p.value);
  return (
    <input
      id={p.id}
      type="text"
      readOnly
      disabled
      className={`${inputClass} bg-[#F3F3F3] text-muted-foreground`}
      value={p.mode === 'create' || shown === '' ? t('autoNumber') : shown}
      aria-describedby={p.describedBy}
    />
  );
}

function LookupFieldInput(p: FieldInputProps) {
  return (
    <LookupInput
      id={p.id}
      labelId={p.labelId}
      relatedObject={p.field.relatedObject}
      value={p.value as LookupFormValue | null}
      onChange={p.onChange}
      disabled={p.disabled}
      invalid={p.invalid}
      describedBy={p.describedBy}
      required={p.field.required}
    />
  );
}

function RichTextFieldInput(p: FieldInputProps) {
  return (
    <RichTextInput
      id={p.id}
      labelId={p.labelId}
      value={text(p.value)}
      onChange={p.onChange}
      disabled={p.disabled}
      invalid={p.invalid}
      describedBy={p.describedBy}
      lines={p.field.visibleLines ?? 5}
    />
  );
}

/**
 * The input of every field type, by type key. null: not shown in the form
 * (computed values, and external lookups, which need an external object).
 */
export const FIELD_INPUTS = {
  auto_number: AutoNumberInput,
  formula: null,
  roll_up_summary: null,
  lookup: LookupFieldInput,
  master_detail: LookupFieldInput,
  external_lookup: null,
  checkbox: CheckboxInput,
  currency: DecimalInput,
  date: makeDateInput('date'),
  datetime: makeDateInput('datetime-local'),
  email: makeTextInput('email'),
  geolocation: GeolocationInput,
  number: DecimalInput,
  percent: DecimalInput,
  phone: makeTextInput('tel'),
  picklist: PicklistInput,
  multi_picklist: MultiPicklistInput,
  text: makeTextInput('text'),
  text_area: TextAreaInput,
  long_text_area: TextAreaInput,
  rich_text_area: RichTextFieldInput,
  encrypted_text: EncryptedInput,
  time: makeDateInput('time'),
  url: makeTextInput('url'),
} satisfies Record<FieldTypeKey, FieldInput | null>;

/** Inputs that are a group of controls (labelled by the label's id, not `for`). */
export const GROUP_INPUT_TYPES: readonly FieldTypeKey[] = [
  'multi_picklist',
  'geolocation',
  'rich_text_area',
];
