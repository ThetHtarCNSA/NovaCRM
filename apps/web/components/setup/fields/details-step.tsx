'use client';

import {
  FIELD_LIMITS,
  FIELD_TYPES,
  type FieldDetail,
  FORMULA_RETURN_TYPES,
  type ObjectDetail,
  type ObjectSummary,
  ROLL_UP_FUNCTIONS,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useId } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  aggregatableFields,
  fieldAutoNumberPreview,
  type FieldFormKey,
  type FieldFormValues,
  formulaHasDecimals,
  hasOption,
  insertableFields,
  lookupClearAllowed,
  offersTrackHistory,
  type RollUpChild,
  rollUpRelationshipLabel,
  rollUpRelationships,
} from '@/lib/field-form';
import { localizedLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { inputClass, selectTriggerClass } from '../styles';
import {
  CheckboxField,
  FormField,
  gridClass,
  RadioGroupField,
  sectionTitleClass,
} from './form-controls';
import { FormulaEditor } from './formula-editor';

type Props = {
  form: FieldFormValues;
  set: <K extends FieldFormKey>(key: K, value: FieldFormValues[K]) => void;
  /** Error messages by input. */
  errors: Partial<Record<FieldFormKey, string>>;
  object: ObjectDetail;
  objects: ObjectSummary[];
  rollUpChildren: RollUpChild[];
  /** The field being edited; null when creating. */
  editing: FieldDetail | null;
  formulaSaveError: string | null;
};

/** Default value formats shown as a hint. */
const DEFAULT_FORMATS: Partial<Record<string, string>> = {
  date: 'YYYY-MM-DD',
  datetime: 'YYYY-MM-DDTHH:mm:ssZ',
  time: 'HH:mm',
  url: 'https://',
};

/**
 * Step 2 (and the Edit page): labels, API name, the type's options (from the
 * field type registry), the common checkboxes, description and help text.
 * A standard field can only change its labels, description and help text.
 */
export function DetailsStep({
  form,
  set,
  errors,
  object,
  objects,
  rollUpChildren,
  editing,
  formulaSaveError,
}: Props) {
  const t = useTranslations('FieldWizard');
  const locale = useLocale();
  const ids = useId();
  const type = form.type;
  const def = FIELD_TYPES[type];
  const lang = locale === 'en' ? 'en' : 'ja';
  const standard = editing !== null && !editing.isCustom;
  /** Settings are locked on standard fields; the relationship target never changes. */
  const locked = standard;
  const has = (option: Parameters<typeof hasOption>[1]) => hasOption(type, option);
  const id = (key: string) => `${ids}-${key}`;

  const textInput = (
    key: FieldFormKey,
    label: string,
    opts: {
      required?: boolean;
      hint?: ReactNode;
      type?: 'text' | 'number';
      disabled?: boolean;
      mono?: boolean;
      placeholder?: string;
      className?: string;
    } = {},
  ) => (
    <FormField
      id={id(key)}
      label={label}
      required={opts.required}
      hint={opts.hint}
      error={errors[key]}
      errorTestId={`error-${key}`}
      className={opts.className}
    >
      {(props) => (
        <input
          {...props}
          type={opts.type ?? 'text'}
          inputMode={opts.type === 'number' ? 'numeric' : undefined}
          className={cn(inputClass, opts.mono && 'font-mono')}
          value={String(form[key])}
          onChange={(e) => set(key, e.target.value as never)}
          disabled={opts.disabled ?? locked}
          placeholder={opts.placeholder}
          autoComplete="off"
        />
      )}
    </FormField>
  );

  const select = <K extends FieldFormKey>(
    key: K,
    label: string,
    options: { value: string; label: string }[],
    opts: { required?: boolean; disabled?: boolean } = {},
  ) => (
    <FormField
      id={id(key)}
      label={label}
      required={opts.required}
      error={errors[key]}
      errorTestId={`error-${key}`}
    >
      {(props) => (
        <Select
          value={String(form[key])}
          onValueChange={(v) => set(key, v as FieldFormValues[K])}
          disabled={opts.disabled ?? locked}
        >
          <SelectTrigger {...props} className={selectTriggerClass}>
            <SelectValue placeholder={t('select')} />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FormField>
  );

  const checkbox = (
    key: FieldFormKey,
    label: string,
    opts: { disabled?: boolean; hint?: string } = {},
  ) => (
    <CheckboxField
      key={key}
      id={id(key)}
      label={label}
      checked={form[key] === true}
      onChange={(v) => set(key, v as never)}
      disabled={opts.disabled ?? locked}
      hint={opts.hint}
    />
  );

  const isNumeric = type === 'number' || type === 'currency' || type === 'percent';
  const lengthLabel = isNumeric ? t('lengthDigits') : t('length');
  const lengthMax =
    type === 'text'
      ? FIELD_LIMITS.textMaxLength
      : type === 'encrypted_text'
        ? FIELD_LIMITS.encryptedMaxLength
        : type === 'long_text_area' || type === 'rich_text_area'
          ? FIELD_LIMITS.longTextMaxLength
          : FIELD_LIMITS.numberMaxDigits;

  // Relationship targets: master-detail cannot point at its own object.
  const targetObjects = [...objects]
    .filter((o) => type !== 'master_detail' || o.id !== object.id)
    .sort((a, b) => localizedLabel(a, locale).localeCompare(localizedLabel(b, locale), locale));
  const relationships = rollUpRelationships(object);
  const summarized = rollUpChildren.find((c) => c.id === form.summarizedObjectId);
  const aggregatable = summarized ? aggregatableFields(summarized.fields) : [];
  const preview = type === 'auto_number' ? fieldAutoNumberPreview(form) : null;
  const formulaFieldApiName = editing
    ? editing.apiName
    : /^[A-Za-z][A-Za-z0-9_]*$/.test(form.apiName.trim())
      ? `${form.apiName.trim().replace(/__c$/i, '')}__c`
      : null;

  return (
    <>
      <h2 className={sectionTitleClass}>
        {t('step2')} — {def.label[lang]}
      </h2>

      <div className={gridClass}>
        {textInput('labelJa', t('labelJa'), { required: true, disabled: false })}
        {textInput('labelEn', t('labelEn'), { required: true, disabled: false })}
        <FormField
          id={id('apiName')}
          label={t('apiName')}
          required
          hint={editing ? undefined : t('apiNameHint')}
          error={errors.apiName}
          errorTestId="error-apiName"
        >
          {(props) => (
            <span className="flex items-center gap-1.5">
              <input
                {...props}
                className={cn(inputClass, 'font-mono')}
                value={form.apiName}
                onChange={(e) => set('apiName', e.target.value)}
                disabled={editing !== null}
                autoComplete="off"
                spellCheck={false}
              />
              {(!editing || editing.isCustom) && (
                <span className="font-mono text-muted-foreground">__c</span>
              )}
            </span>
          )}
        </FormField>

        {has('length') &&
          textInput('length', lengthLabel, {
            type: 'number',
            required: true,
            hint: t('maxHint', { max: lengthMax.toLocaleString(locale) }),
          })}
        {has('decimal_places') &&
          type !== 'formula' &&
          textInput('decimalPlaces', t('decimalPlaces'), {
            type: 'number',
            required: true,
            hint: isNumeric ? t('digitsHint', { max: FIELD_LIMITS.numberMaxDigits }) : undefined,
          })}
        {has('visible_lines') &&
          textInput('visibleLines', t('visibleLines'), {
            type: 'number',
            required: true,
            hint: t('rangeHint', {
              min: FIELD_LIMITS.visibleLinesMin,
              max: FIELD_LIMITS.visibleLinesMax,
            }),
          })}
        {has('default_value') &&
          textInput('defaultValue', t('defaultValue'), {
            hint: DEFAULT_FORMATS[type]
              ? t('defaultFormat', { format: DEFAULT_FORMATS[type] })
              : undefined,
          })}

        {type === 'encrypted_text' && (
          <>
            {select('maskType', t('maskType'), [
              { value: 'all', label: t('maskAll') },
              { value: 'last_four', label: t('maskLastFour') },
              { value: 'credit_card', label: t('maskCreditCard') },
            ])}
            {select('maskChar', t('maskChar'), [
              { value: '*', label: '*' },
              { value: 'X', label: 'X' },
            ])}
          </>
        )}

        {type === 'geolocation' &&
          select('notation', t('notation'), [
            { value: 'decimal', label: t('notationDecimal') },
            { value: 'dms', label: t('notationDms') },
          ])}

        {type === 'auto_number' && (
          <>
            {textInput('displayFormat', t('displayFormat'), {
              required: true,
              mono: true,
              hint: t('displayFormatHint'),
            })}
            {textInput('startingNumber', t('startingNumber'), {
              type: 'number',
              required: true,
              disabled: locked || editing !== null,
            })}
            <p
              className="col-span-full m-0 rounded-md bg-[#F3F3F3] px-3 py-2 font-mono text-[13px]"
              data-testid="field-auto-number-preview"
              aria-live="polite"
            >
              {preview === null ? t('previewUnavailable') : t('preview', { value: preview })}
            </p>
          </>
        )}

        {/* OwnerId, CreatedById, …: they point at users and have no related list. */}
        {(type === 'lookup' || type === 'master_detail') && !editing?.systemColumn && (
          <>
            {select(
              'relatedObjectId',
              t('relatedTo'),
              targetObjects.map((o) => ({
                value: o.id,
                label: `${localizedLabel(o, locale)} (${o.apiName})`,
              })),
              { required: true, disabled: locked || editing !== null },
            )}
            {textInput('relatedListLabelJa', t('relatedListLabelJa'))}
            {textInput('relatedListLabelEn', t('relatedListLabelEn'))}
          </>
        )}

        {type === 'roll_up_summary' && (
          <>
            {select(
              'relationshipFieldId',
              t('summarizedObject'),
              relationships.map((r) => ({
                value: r.fieldId,
                label: rollUpRelationshipLabel(r, locale),
              })),
              { required: true, disabled: locked || editing !== null },
            )}
            {select(
              'function',
              t('rollUpType'),
              ROLL_UP_FUNCTIONS.map((fn) => ({ value: fn, label: t(`functions.${fn}`) })),
            )}
            {form.function !== 'COUNT' && (
              <>
                {select(
                  'fieldToAggregate',
                  t('fieldToAggregate'),
                  aggregatable.map((f) => ({
                    value: f.apiName,
                    label: `${localizedLabel(f, locale)} (${f.apiName})`,
                  })),
                  { required: true },
                )}
                {summarized && aggregatable.length === 0 && (
                  <p className="col-span-full m-0 rounded-md bg-[#FFFBEB] px-3 py-2 text-[13px] text-[#92400E]">
                    {t('noAggregatable')}
                  </p>
                )}
              </>
            )}
          </>
        )}

        {type === 'formula' && (
          <>
            {select(
              'returnType',
              t('returnType'),
              FORMULA_RETURN_TYPES.map((rt) => ({ value: rt, label: t(`returnTypes.${rt}`) })),
            )}
            {formulaHasDecimals(form.returnType) &&
              textInput('decimalPlaces', t('decimalPlaces'), {
                type: 'number',
                hint: t('formulaDecimalsHint'),
              })}
          </>
        )}
      </div>

      {(type === 'picklist' || type === 'multi_picklist') && (
        <div className="flex flex-col gap-2.5">
          <FormField
            id={id('picklistValues')}
            label={t('picklistValues')}
            required
            hint={editing ? t('picklistEditHint') : undefined}
            error={errors.picklistValues}
            errorTestId="error-picklistValues"
          >
            {(props) => (
              <textarea
                {...props}
                className={cn(inputClass, 'h-32 py-2')}
                value={form.picklistValues}
                onChange={(e) => set('picklistValues', e.target.value)}
                placeholder={'Gold\nSilver\nBronze'}
                disabled={locked}
              />
            )}
          </FormField>
          <div className="flex flex-wrap gap-x-6 gap-y-2.5">
            {checkbox('firstValueDefault', t('firstValueDefault'))}
            {checkbox('sortAlphabetically', t('sortAlphabetically'))}
            {checkbox('restricted', t('restricted'))}
          </div>
        </div>
      )}

      {type === 'formula' && (
        <FormulaEditor
          objectApiName={object.apiName}
          fieldApiName={formulaFieldApiName}
          fields={insertableFields(object, editing?.apiName ?? null)}
          value={form.formula}
          returnType={form.returnType}
          onChange={(v) => set('formula', v)}
          error={errors.formula}
          saveError={formulaSaveError}
        />
      )}
      {type === 'formula' && (
        <RadioGroupField
          name={id('blankHandling')}
          legend={t('blankHandling')}
          value={form.blankHandling}
          onChange={(v) => set('blankHandling', v)}
          disabled={locked}
          options={[
            { value: 'zero', label: t('blankZero') },
            { value: 'blank', label: t('blankBlank') },
          ]}
        />
      )}

      {type === 'roll_up_summary' && relationships.length === 0 && (
        <p className="m-0 rounded-md bg-[#FFFBEB] px-3 py-2 text-[13px] text-[#92400E]">
          {t('disabled.rollUpNoChild')}
        </p>
      )}

      {type === 'lookup' && (
        <RadioGroupField
          name={id('onDelete')}
          legend={t('onDelete')}
          value={form.onDelete}
          onChange={(v) => set('onDelete', v)}
          disabled={locked}
          options={[
            {
              value: 'clear',
              label: t('onDeleteClear'),
              disabled: !lookupClearAllowed(form),
            },
            { value: 'restrict', label: t('onDeleteRestrict') },
          ]}
          hint={lookupClearAllowed(form) ? undefined : t('onDeleteRequiredHint')}
          error={errors.onDelete}
        />
      )}

      {type === 'master_detail' && (
        <div className="flex flex-col gap-2.5">
          <RadioGroupField
            name={id('sharing')}
            legend={t('sharing')}
            value={form.sharing}
            onChange={(v) => set('sharing', v)}
            disabled={locked}
            options={[
              { value: 'read_only', label: t('sharingReadOnly') },
              { value: 'read_write', label: t('sharingReadWrite') },
            ]}
          />
          {checkbox('allowReparenting', t('allowReparenting'))}
          <p className="m-0 rounded-md bg-[#E8F0FA] px-3 py-2 text-[13px] text-primary">
            {t('masterDetailNote')}
          </p>
        </div>
      )}

      {type === 'checkbox' && (
        <RadioGroupField
          name={id('defaultChecked')}
          legend={t('defaultValue')}
          value={form.defaultChecked ? 'checked' : 'unchecked'}
          onChange={(v) => set('defaultChecked', v === 'checked')}
          disabled={locked}
          className="flex-row gap-6 [&>legend]:w-full"
          options={[
            { value: 'checked', label: t('checked') },
            { value: 'unchecked', label: t('unchecked') },
          ]}
        />
      )}

      <div className="flex flex-wrap gap-x-6 gap-y-2.5">
        {(has('required') || def.alwaysRequired) &&
          checkbox('required', t('required'), {
            disabled: locked || def.alwaysRequired,
            hint: def.alwaysRequired ? t('alwaysRequired') : undefined,
          })}
        {has('unique') && checkbox('unique', t('unique'))}
        {has('case_sensitive') &&
          checkbox('caseSensitive', t('caseSensitive'), { disabled: locked || !form.unique })}
        {has('external_id') && checkbox('externalId', t('externalId'))}
        {has('generate_for_existing') && checkbox('generateForExisting', t('generateForExisting'))}
        {offersTrackHistory(type, editing?.systemColumn) &&
          checkbox('trackHistory', t('trackHistory'), { disabled: false })}
      </div>

      <div className={gridClass}>
        <FormField id={id('description')} label={t('description')} error={errors.description}>
          {(props) => (
            <textarea
              {...props}
              className={cn(inputClass, 'h-16 py-2')}
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
            />
          )}
        </FormField>
        <FormField
          id={id('helpText')}
          label={t('helpText')}
          hint={t('helpTextHint')}
          error={errors.helpText}
        >
          {(props) => (
            <textarea
              {...props}
              className={cn(inputClass, 'h-16 py-2')}
              value={form.helpText}
              onChange={(e) => set('helpText', e.target.value)}
            />
          )}
        </FormField>
      </div>
    </>
  );
}
