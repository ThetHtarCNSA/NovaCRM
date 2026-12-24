'use client';

import {
  isComputedField,
  type FieldDetail,
  type FieldTypeKey,
  type FormulaError,
  type ObjectDetail,
  type ObjectSummary,
  type ProfileSummary,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useId, useRef, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Link, useRouter } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import {
  emptyFieldForm,
  fieldFormFromDetail,
  fieldPath,
  fieldsTabPath,
  type FieldFormKey,
  type FieldFormValues,
  formKeyOfPath,
  isFieldFormChanged,
  lookupClearAllowed,
  mustBeInLayout,
  newFieldPath,
  setPermission,
  stepOfKey,
  suggestFieldApiName,
  toCreateFieldBody,
  toUpdateFieldBody,
  validateFieldForm,
  type RollUpChild,
  selectRollUpRelationship,
  type WizardStep,
  withDefaultRollUpRelationship,
  withType,
  WIZARD_STEPS,
} from '@/lib/field-form';
import { localizedLabel } from '@/lib/labels';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';
import { cn } from '@/lib/utils';
import { buttonClass, cardClass, primaryButtonClass, tableClass } from '../styles';
import { type Status, StatusMessage } from '../status-message';
import { DetailsStep } from './details-step';
import { CheckboxField, sectionTitleClass } from './form-controls';
import { TypeStep } from './type-step';

type Props = {
  object: ObjectDetail;
  /** Every object (lookup / master-detail targets). */
  objects: ObjectSummary[];
  profiles: ProfileSummary[];
  /** Master-detail children with their fields (roll-up summary). */
  rollUpChildren: RollUpChild[];
  /** null: New Custom Field (starts at step 1); otherwise the field edited (starts at step 2, type locked). */
  field: FieldDetail | null;
  initialStatus: Status | null;
};

/**
 * New Custom Field wizard (prototype, like Salesforce): 1 data type ·
 * 2 details · 3 field-level security · 4 page layout, with Cancel /
 * Previous / Next / Save / Save & New. Edit uses the same screens and opens
 * at step 2 with the type locked. Step 2 is checked in the browser with the
 * shared zod schemas before Next and Save; the API checks everything again.
 */
export function FieldWizard({
  object,
  objects,
  profiles,
  rollUpChildren,
  field,
  initialStatus,
}: Props) {
  const t = useTranslations('FieldWizard');
  const tCommon = useTranslations('Common');
  const tDetail = useTranslations('ObjectDetail');
  const locale = useLocale();
  const router = useRouter();
  const ids = useId();
  const editing = field !== null;
  const firstStep: WizardStep = editing ? 2 : 1;

  const [initial] = useState<FieldFormValues>(() =>
    field ? fieldFormFromDetail(field) : emptyFieldForm(profiles),
  );
  const [form, setForm] = useState<FieldFormValues>(initial);
  const [step, setStep] = useState<WizardStep>(firstStep);
  // Until the admin types a name, it follows the English label (blank without one).
  const [apiNameTouched, setApiNameTouched] = useState(editing);
  const [errors, setErrors] = useState<Partial<Record<FieldFormKey, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [formulaSaveError, setFormulaSaveError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(initialStatus);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  useUnsavedChangesGuard(!saved && isFieldFormChanged(initial, form), tDetail('discardConfirm'));

  const objectLabel = localizedLabel(object, locale);
  const standard = field !== null && !field.isCustom;
  const title = !editing ? t('newTitle') : standard ? t('editStandardTitle') : t('editTitle');
  const cancelHref = field
    ? fieldPath(object.apiName, field.apiName)
    : fieldsTabPath(object.apiName);
  const layoutName = object.layout ? localizedLabel(object.layout, locale) : t('defaultLayout');
  const computed = isComputedField(form.type, field?.systemColumn);
  const errorText = (key: string) => t(`errors.${key}`);

  function set<K extends FieldFormKey>(key: K, value: FieldFormValues[K]) {
    if (key === 'apiName') setApiNameTouched(true);
    setForm((f) => {
      const next = { ...f, [key]: value };
      if (key === 'labelEn' && !apiNameTouched) next.apiName = suggestFieldApiName(String(value));
      if (key === 'unique' && value === false) next.caseSensitive = false;
      if (key === 'required' && value === true) next.addToLayout = true;
      // A required lookup can only restrict the delete of the related record.
      if (!lookupClearAllowed(next)) next.onDelete = 'restrict';
      if (key === 'relationshipFieldId') {
        return selectRollUpRelationship({ ...f, ...next }, object, String(value));
      }
      return next;
    });
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e));
    if (key === 'formula') setFormulaSaveError(null);
  }

  function chooseType(type: FieldTypeKey) {
    setForm((f) => withDefaultRollUpRelationship(withType(f, type, profiles), object));
    setErrors({});
  }

  function goTo(next: WizardStep) {
    setStep(next);
    setFormError(null);
    requestAnimationFrame(() => panel.current?.focus());
  }

  /** Checks step 2 in the browser; shows the errors and returns false when invalid. */
  function checkDetails(): boolean {
    const found = validateFieldForm(form, field);
    const messages = Object.fromEntries(
      Object.entries(found).map(([key, e]) => [key, errorText(e)]),
    ) as Partial<Record<FieldFormKey, string>>;
    setErrors(messages);
    if (Object.keys(messages).length === 0) return true;
    setStep(2);
    setFormError(t('invalid'));
    focusFirstError(panel.current);
    return false;
  }

  function onNext() {
    if (step === 2 && !checkDetails()) return;
    if (step < 4) goTo((step + 1) as WizardStep);
  }

  function onPrevious() {
    if (step > firstStep) goTo((step - 1) as WizardStep);
  }

  async function save(andNew: boolean) {
    if (pending) return;
    setFormError(null);
    setFormulaSaveError(null);
    setStatus(null);
    if (!checkDetails()) return;

    setPending(true);
    const result = field
      ? await apiRequest<FieldDetail>('PATCH', fieldApiPath(object.apiName, field.apiName), {
          locale,
          body: toUpdateFieldBody(form, field),
        })
      : await apiRequest<FieldDetail>(
          'POST',
          `/metadata/objects/${encodeURIComponent(object.apiName)}/fields`,
          { locale, body: toCreateFieldBody(form) },
        );

    if (result.ok) {
      setSaved(true);
      const label = localizedLabel(result.data, locale);
      router.push(
        andNew
          ? `${newFieldPath(object.apiName)}?${new URLSearchParams({ [editing ? 'saved' : 'created']: label })}`
          : `${fieldPath(object.apiName, result.data.apiName)}?status=${editing ? 'saved' : 'created'}`,
      );
      router.refresh();
      return;
    }

    setPending(false);
    const { error } = result;
    const messages: Partial<Record<FieldFormKey, string>> = {};
    let errorStep: WizardStep | null = null;
    for (const [path, message] of Object.entries(error.fieldErrors)) {
      const key = formKeyOfPath(path);
      if (!key || key in messages) continue;
      messages[key] = message;
      const s = stepOfKey(key);
      if (errorStep === null || s < errorStep) errorStep = s;
    }
    const formulaError = error.details.formulaError as FormulaError | undefined;
    if (formulaError?.message) {
      setFormulaSaveError(locale === 'en' ? formulaError.message.en : formulaError.message.ja);
    }
    setErrors(messages);
    setFormError(
      error.code === 'NETWORK'
        ? tCommon('networkError')
        : (error.message ?? tCommon('unknownError')),
    );
    if (errorStep !== null && errorStep !== step) setStep(errorStep);
    focusFirstError(panel.current);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Enter in an input: Next until the last step, then Save.
    event.preventDefault();
    if (step < 4) onNext();
    else void save(false);
  }

  const stepTitles: Record<WizardStep, string> = {
    1: t('step1'),
    2: t('step2'),
    3: t('step3'),
    4: t('step4'),
  };
  const canSave = step === 4 || (editing && step >= 2);

  return (
    <>
      <div>
        <Link href={cancelHref} className="text-[13px] text-primary hover:underline">
          ← {t('back', { object: objectLabel })}
        </Link>
      </div>
      <section className={`${cardClass} flex flex-col gap-3 px-5 py-4`}>
        <div>
          <div className="text-xs text-muted-foreground">{objectLabel}</div>
          <h1 className="m-0 text-xl font-bold">{title}</h1>
        </div>
        <ol aria-label={t('stepsLabel')} className="m-0 flex list-none flex-wrap gap-2 p-0">
          {WIZARD_STEPS.map((n) => {
            const current = n === step;
            const done = n < step;
            return (
              <li
                key={n}
                aria-current={current ? 'step' : undefined}
                data-testid={`wizard-step-${n}`}
                className={cn(
                  'flex-[1_1_180px] rounded-md px-3 py-2.5 text-[13px]',
                  current
                    ? 'bg-primary font-bold text-primary-foreground'
                    : done
                      ? 'bg-[#E8F0FA] text-primary'
                      : 'bg-[#F3F3F3] text-[#5C5C5C]',
                  editing && n === 1 && 'line-through opacity-60',
                )}
              >
                {stepTitles[n]}
              </li>
            );
          })}
        </ol>
      </section>

      <StatusMessage status={status} />

      <form
        noValidate
        onSubmit={onSubmit}
        className={`${cardClass} flex flex-col gap-4 p-5`}
        aria-label={title}
      >
        <div
          ref={panel}
          tabIndex={-1}
          className="flex flex-col gap-4 outline-none"
          data-testid="wizard-panel"
        >
          {step === 1 && <TypeStep object={object} value={form.type} onChange={chooseType} />}

          {step === 2 && (
            <DetailsStep
              form={form}
              set={set}
              errors={errors}
              object={object}
              objects={objects}
              rollUpChildren={rollUpChildren}
              editing={field}
              formulaSaveError={formulaSaveError}
            />
          )}

          {step === 3 && (
            <>
              <h2 className={sectionTitleClass}>{t('step3')}</h2>
              <p className="m-0 text-sm text-[#3E3E3C]">{t('step3Desc')}</p>
              {computed && (
                <p className="m-0 text-[13px] text-muted-foreground">{t('computedReadOnly')}</p>
              )}
              <div className="overflow-x-auto">
                <table className={`${tableClass} max-w-[640px]`} data-testid="fls-table">
                  <thead>
                    <tr>
                      <th scope="col" className="w-1/2">
                        {t('profile')}
                      </th>
                      <th scope="col">{t('visible')}</th>
                      <th scope="col">{t('readOnly')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.fieldPermissions.map((p) => {
                      const profile = localizedLabel(p, locale);
                      return (
                        <tr key={p.profileId} data-testid={`fls-row-${p.profileId}`}>
                          <th scope="row" className="font-semibold">
                            {profile}
                          </th>
                          <td>
                            <Checkbox
                              checked={p.visible}
                              onCheckedChange={(v) =>
                                setForm((f) =>
                                  setPermission(
                                    f,
                                    p.profileId,
                                    { visible: v === true },
                                    field?.systemColumn,
                                  ),
                                )
                              }
                              aria-label={t('visibleFor', { profile })}
                            />
                          </td>
                          <td>
                            <Checkbox
                              checked={p.readOnly}
                              onCheckedChange={(v) =>
                                setForm((f) =>
                                  setPermission(
                                    f,
                                    p.profileId,
                                    { readOnly: v === true },
                                    field?.systemColumn,
                                  ),
                                )
                              }
                              disabled={computed}
                              aria-label={t('readOnlyFor', { profile })}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {errors.fieldPermissions && (
                <p className="m-0 text-xs text-destructive">{errors.fieldPermissions}</p>
              )}
            </>
          )}

          {step === 4 && (
            <>
              <h2 className={sectionTitleClass}>{t('step4')}</h2>
              <p className="m-0 text-sm text-[#3E3E3C]">{t('step4Desc')}</p>
              <CheckboxField
                id={`${ids}-layout`}
                label={t('addToLayout', { layout: layoutName })}
                checked={mustBeInLayout(form) || field?.isNameField === true || form.addToLayout}
                onChange={(v) => set('addToLayout', v)}
                disabled={mustBeInLayout(form) || field?.isNameField === true}
                hint={
                  mustBeInLayout(form) || field?.isNameField ? t('layoutRequiredNote') : undefined
                }
              />
              {errors.addToLayout && (
                <p className="m-0 text-xs text-destructive">{errors.addToLayout}</p>
              )}
            </>
          )}
        </div>

        {formError && (
          <p
            role="alert"
            data-testid="field-form-error"
            className="m-0 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[13px] text-destructive"
          >
            {formError}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E5E5E5] pt-3.5">
          <Link href={cancelHref} className={buttonClass}>
            {t('cancel')}
          </Link>
          {step > firstStep && (
            <button type="button" className={buttonClass} onClick={onPrevious} disabled={pending}>
              {t('previous')}
            </button>
          )}
          {step < 4 && (
            <button
              type="button"
              className={canSave ? buttonClass : primaryButtonClass}
              onClick={onNext}
              disabled={pending}
            >
              {t('next')}
            </button>
          )}
          {canSave && (
            <>
              <button
                type="button"
                className={buttonClass}
                onClick={() => void save(true)}
                disabled={pending}
              >
                {t('saveNew')}
              </button>
              <button
                type="button"
                className={primaryButtonClass}
                onClick={() => void save(false)}
                disabled={pending}
              >
                {pending ? t('saving') : t('save')}
              </button>
            </>
          )}
        </div>
      </form>
    </>
  );
}

function fieldApiPath(objectApiName: string, fieldApiName: string) {
  return `/metadata/objects/${encodeURIComponent(objectApiName)}/fields/${encodeURIComponent(fieldApiName)}`;
}

/** Moves focus to the first input marked invalid (after React has rendered it). */
function focusFirstError(root: HTMLElement | null) {
  requestAnimationFrame(() => {
    root?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });
}
