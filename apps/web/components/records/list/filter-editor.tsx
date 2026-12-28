'use client';

import {
  FILTER_LIMITS,
  FILTER_LOGIC_MAX_LENGTH,
  type FilterOperator,
  filterOperatorsOf,
  filterValueKind,
  needsFilterValue,
  type RecordDescribeField,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import { buttonClass, inputClass, labelClass } from '@/components/setup/styles';
import { XIcon } from '@/components/ui/icons';
import { localizedLabel } from '@/lib/labels';
import { type ConditionForm, withConditionField } from '@/lib/list-view';
import { cn } from '@/lib/utils';

type Props = {
  conditions: ConditionForm[];
  logic: string;
  choices: readonly RecordDescribeField[];
  disabled: boolean;
  /** Server messages by path ("conditions.0.values", "logic"). */
  errors: Record<string, string>;
  logicProblem: string | null;
  onChange: (next: { conditions?: ConditionForm[]; logic?: string }) => void;
};

/** Filter conditions (field, operator, value) and the logic that joins them. */
export function FilterEditor({
  conditions,
  logic,
  choices,
  disabled,
  errors,
  logicProblem,
  onChange,
}: Props) {
  const t = useTranslations('ListView');
  const id = useId();
  const replace = (index: number, next: ConditionForm) =>
    onChange({ conditions: conditions.map((c, i) => (i === index ? next : c)) });
  const logicError = logicProblem ?? errors.logic;

  return (
    <div className="flex flex-col gap-2.5">
      {conditions.length === 0 && (
        <p className="m-0 text-[13px] text-muted-foreground">{t('noConditions')}</p>
      )}
      {conditions.map((condition, index) => (
        <ConditionRow
          key={condition.key}
          number={index + 1}
          condition={condition}
          choices={choices}
          disabled={disabled}
          error={
            errors[`conditions.${index}.field`] ??
            errors[`conditions.${index}.operator`] ??
            errors[`conditions.${index}.values`]
          }
          onChange={(next) => replace(index, next)}
          onRemove={() => onChange({ conditions: conditions.filter((_, i) => i !== index) })}
        />
      ))}
      <div>
        <button
          type="button"
          className={buttonClass}
          disabled={disabled || conditions.length >= FILTER_LIMITS.maxConditions}
          onClick={() => {
            const key = Math.max(-1, ...conditions.map((c) => c.key)) + 1;
            onChange({
              conditions: [
                ...conditions,
                { key, field: '', operator: 'eq', values: [], problem: null },
              ],
            });
          }}
        >
          + {t('addCondition')}
        </button>
      </div>
      {conditions.length > 1 && (
        <div className={labelClass}>
          <label htmlFor={`${id}-logic`}>{t('logic')}</label>
          <input
            id={`${id}-logic`}
            className={inputClass}
            value={logic}
            maxLength={FILTER_LOGIC_MAX_LENGTH}
            placeholder={conditions.map((_, i) => i + 1).join(' AND ')}
            disabled={disabled}
            autoComplete="off"
            aria-invalid={logicError ? true : undefined}
            aria-describedby={`${id}-logic-hint`}
            onChange={(e) => onChange({ logic: e.target.value })}
          />
          <p id={`${id}-logic-hint`} className="m-0 text-xs text-muted-foreground">
            {logicError ? <span className="text-destructive">{logicError}</span> : t('logicHint')}
          </p>
        </div>
      )}
    </div>
  );
}

type RowProps = {
  number: number;
  condition: ConditionForm;
  choices: readonly RecordDescribeField[];
  disabled: boolean;
  error: string | undefined;
  onChange: (condition: ConditionForm) => void;
  onRemove: () => void;
};

function ConditionRow({
  number,
  condition,
  choices,
  disabled,
  error,
  onChange,
  onRemove,
}: RowProps) {
  const t = useTranslations('ListView');
  const locale = useLocale();
  const field = choices.find((f) => f.apiName === condition.field);
  const problem = condition.problem && t(`conditionProblem.${condition.problem}`);
  const message = problem ?? error;

  return (
    <div
      role="group"
      aria-label={t('condition', { number })}
      data-testid={`condition-${number}`}
      className={cn(
        'flex flex-wrap items-start gap-2 rounded-md border border-[#E5E5E5] bg-white p-2',
        message && 'border-destructive',
      )}
    >
      <span className="w-5 pt-2 text-center text-sm font-semibold text-muted-foreground">
        {number}
      </span>
      <select
        className={cn(inputClass, 'min-w-36 flex-[1_1_9rem]')}
        aria-label={t('field')}
        value={condition.field}
        disabled={disabled}
        onChange={(e) => {
          const next = choices.find((f) => f.apiName === e.target.value);
          if (next) onChange(withConditionField(condition, next));
        }}
      >
        <option value="" disabled>
          {t('chooseField')}
        </option>
        {choices.map((f) => (
          <option key={f.apiName} value={f.apiName}>
            {localizedLabel(f, locale)}
          </option>
        ))}
      </select>
      <select
        className={cn(inputClass, 'w-36')}
        aria-label={t('operator')}
        value={condition.operator}
        disabled={disabled || !field}
        onChange={(e) => onChange({ ...condition, operator: e.target.value as FilterOperator })}
      >
        {(field ? filterOperatorsOf(field.type) : [condition.operator]).map((op) => (
          <option key={op} value={op}>
            {t(`operators.${op}`)}
          </option>
        ))}
      </select>
      <div className="min-w-40 flex-[1_1_10rem]">
        {field && needsFilterValue(condition.operator) && (
          <ValueInput
            field={field}
            values={condition.values}
            disabled={disabled}
            onChange={(values) => onChange({ ...condition, values })}
          />
        )}
      </div>
      <button
        type="button"
        className={cn(buttonClass, 'size-[38px] shrink-0 px-0')}
        aria-label={t('removeCondition', { number })}
        disabled={disabled}
        onClick={onRemove}
      >
        <XIcon className="size-4" />
      </button>
      {message && <p className="m-0 w-full pl-7 text-xs text-destructive">{message}</p>}
    </div>
  );
}

type ValueProps = {
  field: RecordDescribeField;
  values: string[];
  disabled: boolean;
  onChange: (values: string[]) => void;
};

function ValueInput({ field, values, disabled, onChange }: ValueProps) {
  const t = useTranslations('ListView');
  const tForm = useTranslations('RecordForm');
  const locale = useLocale();
  const kind = filterValueKind(field.type);
  const common = { className: inputClass, 'aria-label': t('value'), disabled };

  if (kind === 'checkbox') {
    return (
      <select {...common} value={values[0] ?? 'true'} onChange={(e) => onChange([e.target.value])}>
        <option value="true">{t('checked')}</option>
        <option value="false">{t('unchecked')}</option>
      </select>
    );
  }
  if (kind === 'picklist' || kind === 'multi_picklist') {
    return (
      <div
        role="group"
        aria-label={t('value')}
        className="max-h-32 overflow-y-auto rounded-md border border-[#A8A8A8] bg-white px-2.5 py-1"
      >
        {field.picklistValues.map((v) => {
          const label = localizedLabel(v, locale);
          return (
            <label key={v.apiName} className="flex h-7 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                disabled={disabled}
                checked={values.includes(v.apiName)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? [...values, v.apiName]
                      : values.filter((x) => x !== v.apiName),
                  )
                }
              />
              {v.isActive ? label : tForm('inactiveOption', { label })}
            </label>
          );
        })}
      </div>
    );
  }
  const type = kind === 'date' || kind === 'datetime' ? 'date' : kind === 'time' ? 'time' : 'text';
  return (
    <input
      {...common}
      type={type}
      inputMode={kind === 'number' ? 'decimal' : undefined}
      // Stored times have seconds and milliseconds.
      value={type === 'time' ? (values[0] ?? '').slice(0, 5) : (values[0] ?? '')}
      maxLength={FILTER_LIMITS.valueMaxLength}
      autoComplete="off"
      onChange={(e) => onChange([e.target.value])}
    />
  );
}
