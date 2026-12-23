'use client';

import type { ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { labelClass } from '../styles';

export type InputProps = {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
};

/**
 * A labelled input with its hint and error (aria-describedby wired).
 * `children` renders the input with the props it needs.
 */
export function FormField({
  id,
  label,
  required,
  hint,
  error,
  errorTestId,
  className,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string;
  /** data-testid of the error text (default: error-<id suffix>). */
  errorTestId?: string;
  className?: string;
  children: (props: InputProps) => ReactNode;
}) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className={cn(labelClass, className)}>
      <label htmlFor={id}>
        {label}
        {required && (
          <span className="ml-1 text-destructive" aria-hidden>
            *
          </span>
        )}
      </label>
      {children({
        id,
        ...(error ? { 'aria-invalid': true as const } : {}),
        ...(describedBy ? { 'aria-describedby': describedBy } : {}),
      })}
      {hint && !error && (
        <p id={`${id}-hint`} className="m-0 text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="m-0 text-xs text-destructive" data-testid={errorTestId}>
          {error}
        </p>
      )}
    </div>
  );
}

/** A checkbox with its label and an optional hint. */
export function CheckboxField({
  id,
  label,
  checked,
  onChange,
  disabled,
  hint,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <div className="flex items-start gap-2.5 text-sm">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
        disabled={disabled}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      <div>
        <label htmlFor={id} className={cn('cursor-pointer', disabled && 'cursor-not-allowed')}>
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="m-0 text-xs text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

/** Native radio buttons in a fieldset (arrow keys move between them). */
export function RadioGroupField<T extends string>({
  name,
  legend,
  value,
  options,
  onChange,
  disabled,
  className,
  hint,
  error,
}: {
  name: string;
  legend: string;
  value: T;
  /** `disabled`: this option only (e.g. not allowed with the other settings). */
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
  hint?: string;
  error?: string;
}) {
  return (
    <fieldset className={cn('m-0 flex flex-col gap-2 border-0 p-0', className)}>
      <legend className="mb-2 text-[13px] text-[#3E3E3C]">{legend}</legend>
      {options.map((o) => (
        <label
          key={o.value}
          className={cn(
            'flex cursor-pointer items-center gap-2 text-sm',
            o.disabled && 'cursor-not-allowed text-muted-foreground',
          )}
        >
          <input
            type="radio"
            name={name}
            className="size-4 accent-primary"
            checked={value === o.value}
            onChange={() => onChange(o.value)}
            disabled={disabled || o.disabled}
          />
          {o.label}
        </label>
      ))}
      {hint && <p className="m-0 text-xs text-muted-foreground">{hint}</p>}
      {error && (
        <p role="alert" className="m-0 text-xs text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}

export const sectionTitleClass =
  'm-0 border-b border-[#E5E5E5] pb-2 text-base font-bold text-[#181818]';
export const gridClass = 'grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-x-6 gap-y-3.5';
