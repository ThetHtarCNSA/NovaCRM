'use client';

import type { ObjectDetail } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Link, useRouter } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import { SETUP_OBJECTS_PATH } from '@/lib/auth-paths';
import { localizedLabel } from '@/lib/labels';
import {
  autoNumberPreview,
  emptyObjectForm,
  isEditableSetting,
  OBJECT_SETTING_GROUPS,
  type ObjectFormError,
  type ObjectFormKey,
  objectFormFromDetail,
  type ObjectFormValues,
  suggestApiName,
  toCreateBody,
  toUpdateBody,
  validateObjectForm,
} from '@/lib/object-form';
import { cn } from '@/lib/utils';
import {
  buttonClass,
  cardClass,
  inputClass,
  labelClass,
  primaryButtonClass,
  selectTriggerClass,
} from '../styles';

type Props = {
  /** null: New Custom Object; otherwise the object being edited. */
  object: ObjectDetail | null;
};

type BooleanKey = {
  [K in ObjectFormKey]: ObjectFormValues[K] extends boolean ? K : never;
}[ObjectFormKey];

const sectionTitleClass = 'm-0 border-b border-[#E5E5E5] pb-2 text-base font-bold text-[#181818]';
const gridClass = 'grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-x-6 gap-y-3.5';

/**
 * New Custom Object / Edit page (prototype "新規カスタムオブジェクト"): every
 * Salesforce section. Standard objects use the same page with only the
 * labels, description and help setting editable.
 */
export function ObjectForm({ object }: Props) {
  const t = useTranslations('ObjectForm');
  const ts = useTranslations('ObjectSettings');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const router = useRouter();
  const ids = useId();
  const creating = object === null;

  const [form, setForm] = useState<ObjectFormValues>(() =>
    object ? objectFormFromDetail(object) : emptyObjectForm(),
  );
  // Until the admin types a name, it follows the English label (Salesforce).
  const [apiNameTouched, setApiNameTouched] = useState(!creating);
  const [pluralJaTouched, setPluralJaTouched] = useState(!creating);
  const [errors, setErrors] = useState<Partial<Record<ObjectFormKey, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const editable = (key: ObjectFormKey) => isEditableSetting(key, object);
  const errorText = (e: ObjectFormError) => t(`errors.${e}`);

  function set<K extends ObjectFormKey>(key: K, value: ObjectFormValues[K]) {
    // Japanese has no plural: the plural follows the label until it is edited.
    if (key === 'pluralJa') setPluralJaTouched(true);
    setForm((f) => {
      const next = { ...f, [key]: value };
      if (key === 'labelEn' && !apiNameTouched) next.apiName = suggestApiName(String(value));
      if (key === 'labelJa' && !pluralJaTouched) next.pluralJa = String(value);
      return next;
    });
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);

    const found = validateObjectForm(form, object);
    const messages = Object.fromEntries(
      Object.entries(found).map(([key, e]) => [key, errorText(e)]),
    ) as Partial<Record<ObjectFormKey, string>>;
    setErrors(messages);
    if (Object.keys(messages).length > 0) {
      setFormError(t('invalid'));
      focusFirstError(event.currentTarget);
      return;
    }

    setPending(true);
    const result = creating
      ? await apiRequest<ObjectDetail>('POST', '/metadata/objects', {
          locale,
          body: toCreateBody(form),
        })
      : await apiRequest<ObjectDetail>(
          'PATCH',
          `/metadata/objects/${encodeURIComponent(object.apiName)}`,
          { locale, body: toUpdateBody(form, object) },
        );

    if (result.ok) {
      const saved = result.data;
      router.push(
        `${SETUP_OBJECTS_PATH}/${encodeURIComponent(saved.apiName)}?status=${creating ? 'created' : 'saved'}`,
      );
      router.refresh();
      return;
    }
    setPending(false);
    const { error } = result;
    setErrors(error.fieldErrors as Partial<Record<ObjectFormKey, string>>);
    setFormError(
      error.code === 'NETWORK'
        ? tCommon('networkError')
        : (error.message ?? tCommon('unknownError')),
    );
  }

  /** A labelled input with its hint and error (aria-describedby wired). */
  const field = (
    key: ObjectFormKey,
    label: string,
    input: (props: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode,
    opts: { required?: boolean; hint?: ReactNode; className?: string } = {},
  ) => {
    const id = `${ids}-${key}`;
    const error = errors[key];
    const describedBy = error ? `${id}-error` : opts.hint ? `${id}-hint` : undefined;
    return (
      <div className={cn(labelClass, opts.className)}>
        <label htmlFor={id}>
          {label}
          {opts.required && (
            <span className="ml-1 text-destructive" aria-hidden>
              *
            </span>
          )}
        </label>
        {input({
          id,
          ...(error ? { 'aria-invalid': true as const } : {}),
          ...(describedBy ? { 'aria-describedby': describedBy } : {}),
        })}
        {opts.hint && !error && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {opts.hint}
          </p>
        )}
        {error && (
          <p id={`${id}-error`} className="text-xs text-destructive" data-testid={`error-${key}`}>
            {error}
          </p>
        )}
      </div>
    );
  };

  const textInput = (key: ObjectFormKey, label: string, required = true, placeholder?: string) =>
    field(
      key,
      label,
      (props) => (
        <input
          {...props}
          className={inputClass}
          value={String(form[key])}
          onChange={(e) => set(key, e.target.value as never)}
          disabled={!editable(key)}
          required={required}
          placeholder={placeholder}
        />
      ),
      { required },
    );

  const checkbox = (key: BooleanKey, label: string, hint?: string) => {
    const id = `${ids}-${key}`;
    return (
      <div key={key} className="flex items-start gap-2.5 text-sm">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={form[key]}
          onCheckedChange={(v) => set(key, v === true)}
          disabled={!editable(key)}
          aria-describedby={hint ? `${id}-hint` : undefined}
        />
        <div>
          <label htmlFor={id} className="cursor-pointer">
            {label}
          </label>
          {hint && (
            <p id={`${id}-hint`} className="text-xs text-muted-foreground">
              {hint}
            </p>
          )}
        </div>
      </div>
    );
  };

  const radioGroup = <K extends 'helpType' | 'deploymentStatus'>(
    key: K,
    legend: string,
    options: { value: ObjectFormValues[K]; label: string }[],
    className?: string,
  ) => (
    <fieldset className={cn('m-0 flex gap-x-6 gap-y-2 border-0 p-0', className)}>
      <legend className="mb-2 text-[13px] text-[#3E3E3C]">{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="radio"
            name={`${ids}-${key}`}
            className="size-4 accent-primary"
            checked={form[key] === o.value}
            onChange={() => set(key, o.value)}
            disabled={!editable(key)}
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );

  const isAuto = form.recordNameType === 'auto_number';
  const preview = autoNumberPreview(form);
  const title = creating
    ? t('newTitle')
    : object.isCustom
      ? t('editTitle')
      : t('editStandardTitle');
  const backHref = creating
    ? SETUP_OBJECTS_PATH
    : `${SETUP_OBJECTS_PATH}/${encodeURIComponent(object.apiName)}`;

  return (
    <>
      <div>
        <Link href={backHref} className="text-[13px] text-primary hover:underline">
          ← {object ? localizedLabel(object, locale) : t('cancel')}
        </Link>
      </div>
      <section className={`${cardClass} px-5 py-4`}>
        <h1 className="m-0 text-xl font-bold">{title}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {object && !object.isCustom ? t('standardNote') : t('description')}
        </p>
      </section>

      <form
        noValidate
        onSubmit={onSubmit}
        className={`${cardClass} flex flex-col gap-4 p-5`}
        aria-label={title}
      >
        <h2 className={sectionTitleClass}>{t('sectionInfo')}</h2>
        <div className={gridClass}>
          {textInput('labelJa', ts('labelJa'), true, 'プロジェクト')}
          {textInput('labelEn', ts('labelEn'), true, 'Project')}
          {textInput('pluralJa', ts('pluralJa'), true, 'プロジェクト')}
          {textInput('pluralEn', ts('pluralEn'), true, 'Projects')}
          {field(
            'apiName',
            ts('apiName'),
            (props) => (
              <span className="flex items-center gap-1.5">
                <input
                  {...props}
                  className={cn(inputClass, 'font-mono')}
                  value={form.apiName}
                  onChange={(e) => {
                    setApiNameTouched(true);
                    set('apiName', e.target.value);
                  }}
                  disabled={!editable('apiName')}
                  required
                  placeholder="Project"
                  autoComplete="off"
                  spellCheck={false}
                />
                {(creating || object.isCustom) && (
                  <span className="font-mono text-muted-foreground">__c</span>
                )}
              </span>
            ),
            { required: true, hint: creating ? ts('apiNameHint') : undefined },
          )}
          {field(
            'description',
            ts('description'),
            (props) => (
              <textarea
                {...props}
                className={cn(inputClass, 'h-16 py-2')}
                value={form.description}
                onChange={(e) => set('description', e.target.value)}
                disabled={!editable('description')}
              />
            ),
            { className: 'col-span-full' },
          )}
        </div>
        <div className="flex flex-col gap-2">
          {radioGroup(
            'helpType',
            ts('helpType'),
            [
              { value: 'standard', label: ts('helpStandard') },
              { value: 'url', label: ts('helpUrlType') },
            ],
            'flex-col',
          )}
          {form.helpType === 'url' &&
            field(
              'helpUrl',
              ts('helpUrl'),
              (props) => (
                <input
                  {...props}
                  type="url"
                  className={cn(inputClass, 'max-w-[480px]')}
                  value={form.helpUrl}
                  onChange={(e) => set('helpUrl', e.target.value)}
                  disabled={!editable('helpUrl')}
                  placeholder="https://"
                  required
                />
              ),
              { required: true },
            )}
        </div>

        <h2 className={sectionTitleClass}>{t('sectionRecordName')}</h2>
        <div className={gridClass}>
          {textInput('recordNameLabelJa', ts('recordNameLabelJa'))}
          {textInput('recordNameLabelEn', ts('recordNameLabelEn'))}
          {field('recordNameType', ts('recordNameType'), (props) => (
            <Select
              value={form.recordNameType}
              onValueChange={(v) => set('recordNameType', v as ObjectFormValues['recordNameType'])}
              disabled={!editable('recordNameType')}
            >
              <SelectTrigger {...props} className={selectTriggerClass}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="text">{ts('text')}</SelectItem>
                <SelectItem value="auto_number">{ts('autoNumber')}</SelectItem>
              </SelectContent>
            </Select>
          ))}
          {isAuto && (
            <>
              {field(
                'autoNumberFormat',
                ts('autoNumberFormat'),
                (props) => (
                  <input
                    {...props}
                    className={cn(inputClass, 'font-mono')}
                    value={form.autoNumberFormat}
                    onChange={(e) => set('autoNumberFormat', e.target.value)}
                    disabled={!editable('autoNumberFormat')}
                    required
                    spellCheck={false}
                  />
                ),
                { required: true, hint: ts('autoNumberFormatHint') },
              )}
              {field(
                'autoNumberStart',
                creating || object.recordNameType !== 'auto_number'
                  ? ts('autoNumberStart')
                  : ts('autoNumberNext'),
                (props) => (
                  <input
                    {...props}
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    className={inputClass}
                    value={form.autoNumberStart}
                    onChange={(e) => set('autoNumberStart', e.target.value)}
                    disabled={!editable('autoNumberStart')}
                    required
                  />
                ),
                { required: true },
              )}
              <p
                className="col-span-full m-0 rounded-md bg-[#F3F3F3] px-3 py-2 font-mono text-[13px]"
                data-testid="auto-number-preview"
                aria-live="polite"
              >
                {preview === null ? ts('previewUnavailable') : ts('preview', { value: preview })}
              </p>
            </>
          )}
        </div>

        <h2 className={sectionTitleClass}>{t('sectionOptional')}</h2>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-x-6 gap-y-2.5">
          {OBJECT_SETTING_GROUPS.optionalFeatures.map((key) =>
            checkbox(key, ts(key), ts(`${key}Hint`)),
          )}
        </div>

        <h2 className={sectionTitleClass}>{t('sectionClassification')}</h2>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-x-6 gap-y-2.5">
          {OBJECT_SETTING_GROUPS.classification.map((key) =>
            checkbox(key, ts(key), ts(`${key}Hint`)),
          )}
        </div>
        <p className="m-0 text-xs text-muted-foreground">{t('classificationNote')}</p>

        <h2 className={sectionTitleClass}>{t('sectionDeployment')}</h2>
        {radioGroup('deploymentStatus', ts('deploymentStatus'), [
          { value: 'in_development', label: ts('in_development') },
          { value: 'deployed', label: ts('deployed') },
        ])}
        <p className="m-0 text-xs text-muted-foreground">{t('deploymentNote')}</p>

        <h2 className={sectionTitleClass}>{t('sectionSearch')}</h2>
        {checkbox('allowSearch', ts('allowSearch'), ts('allowSearchHint'))}

        <h2 className={sectionTitleClass}>{t('sectionCreation')}</h2>
        <div className="flex flex-col gap-2.5">
          {OBJECT_SETTING_GROUPS.creationOptions.map((key) => checkbox(key, ts(key)))}
        </div>

        {formError && (
          <p
            role="alert"
            data-testid="object-form-error"
            className="m-0 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[13px] text-destructive"
          >
            {formError}
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-[#E5E5E5] pt-3.5">
          <Link href={backHref} className={buttonClass}>
            {t('cancel')}
          </Link>
          <button type="submit" className={primaryButtonClass} disabled={pending}>
            {pending ? t('saving') : t('save')}
          </button>
        </div>
      </form>
    </>
  );
}

/** Moves focus to the first input marked invalid (after React has rendered it). */
function focusFirstError(form: HTMLFormElement) {
  requestAnimationFrame(() => {
    form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });
}
