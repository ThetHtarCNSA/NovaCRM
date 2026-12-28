'use client';

import {
  ACTIVITY_LIMITS,
  ACTIVITY_WHO_OBJECTS,
  type ActivityKind,
  type ActivityRelatedObject,
  type ActivitySummary,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type UserLookupItem,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from 'react';
import { LookupInput, SearchInput } from '@/components/records/form/lookup-input';
import { buttonClass, inputClass, primaryButtonClass } from '@/components/setup/styles';
import {
  activityBody,
  type ActivityFormValues,
  activityValues,
  changedActivityBody,
  NO_RECORD,
  type RecordChoice,
  setStart,
  toggleAllDay,
} from '@/lib/activities';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';

type Props = {
  kind: ActivityKind;
  /** The activity to change; null: a new one starting from `initial`. */
  activity: ActivitySummary | null;
  initial: ActivityFormValues;
  /** Shows every field at once (edit dialog); otherwise the rest is behind 「その他の項目」. */
  expanded?: boolean;
  onSaved: (activity: ActivitySummary) => void;
  onCancel?: () => void;
};

/** API error path → the form field that shows it. */
const FIELDS = [
  'subject',
  'dueDate',
  'status',
  'priority',
  'start',
  'end',
  'location',
  'assigneeId',
  'relatedId',
  'whoId',
  'description',
] as const;
type FieldKey = (typeof FIELDS)[number];
const MORE_FIELDS: readonly FieldKey[] = [
  'status',
  'priority',
  'relatedId',
  'whoId',
  'description',
];

/** Form of a ToDo or an event: quick create in the activity panel, and the edit dialog. */
export function ActivityForm({
  kind,
  activity,
  initial,
  expanded = false,
  onSaved,
  onCancel,
}: Props) {
  const t = useTranslations('Activities');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const ids = useId();
  const [start] = useState(() => (activity ? activityValues(activity) : initial));
  const [values, setValues] = useState(start);
  const [more, setMore] = useState(expanded);
  const [objects, setObjects] = useState<ActivityRelatedObject[] | null>(null);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const changes = changedActivityBody(kind, start, values);
  const dirty = Object.keys(changes).length > 0;
  useUnsavedChangesGuard(dirty && !pending, t('discardConfirm'));

  // The objects a 関連先 can be, when the field is first shown.
  useEffect(() => {
    if (!more || objects) return;
    let stale = false;
    void apiRequest<ActivityRelatedObject[]>('GET', '/activities/related-objects', {
      locale,
    }).then((result) => {
      if (!stale && result.ok) setObjects(result.data);
    });
    return () => {
      stale = true;
    };
  }, [more, objects, locale]);

  const searchUsers = useCallback(
    async (query: string) => {
      const params = new URLSearchParams({ q: query, locale });
      const result = await apiRequest<UserLookupItem[]>('GET', `/users/lookup?${params}`, {
        locale,
      });
      return result.ok ? result.data : null;
    },
    [locale],
  );

  function set(change: Partial<ActivityFormValues>, key?: FieldKey) {
    setValues((v) => ({ ...v, ...change }));
    setFormError(null);
    if (key && errors[key]) setErrors(({ [key]: _, ...rest }) => rest);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!values.assignee) {
      setErrors({ assigneeId: t('required') });
      return;
    }
    setPending(true);
    setErrors({});
    setFormError(null);
    const query = `?locale=${encodeURIComponent(locale)}`;
    const result = activity
      ? await apiRequest<ActivitySummary>('PATCH', `/activities/${activity.id}${query}`, {
          locale,
          body: changes,
        })
      : await apiRequest<ActivitySummary>('POST', `/activities${query}`, {
          locale,
          body: activityBody(kind, values),
        });
    setPending(false);
    if (result.ok) {
      setValues(start);
      onSaved(result.data);
      return;
    }
    const { fieldErrors, code, message } = result.error;
    const shown = Object.fromEntries(
      FIELDS.flatMap((key) => (fieldErrors[key] ? [[key, fieldErrors[key]]] : [])),
    ) as Partial<Record<FieldKey, string>>;
    setErrors(shown);
    if (MORE_FIELDS.some((key) => shown[key])) setMore(true);
    if (Object.keys(shown).length === 0) {
      setFormError(
        code === 'NETWORK' ? tCommon('networkError') : (message ?? tCommon('unknownError')),
      );
    }
  }

  const id = (key: FieldKey) => `${ids}-${key}`;
  const invalid = (key: FieldKey) => ({
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `${id(key)}-error` : undefined,
  });
  const field = (key: FieldKey, label: string, input: ReactNode, required = false) => (
    <div className="flex min-w-0 flex-col gap-1 text-[13px]" data-testid={`activity-field-${key}`}>
      <label id={`${id(key)}-label`} htmlFor={id(key)} className="text-[#3E3E3C]">
        {required && (
          <span className="mr-0.5 text-destructive" aria-hidden="true">
            *
          </span>
        )}
        {label}
      </label>
      {input}
      {errors[key] && (
        <p id={`${id(key)}-error`} role="alert" className="m-0 text-xs text-destructive">
          {errors[key]}
        </p>
      )}
    </div>
  );
  const select = <T extends string>(
    key: FieldKey,
    value: T,
    options: readonly T[],
    label: (option: T) => string,
    onChange: (value: T) => void,
  ) => (
    <select
      id={id(key)}
      className={inputClass}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      {...invalid(key)}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {label(option)}
        </option>
      ))}
    </select>
  );
  /** 関連先 / 名前: the object first, then a record of it. */
  const recordField = (
    key: 'relatedId' | 'whoId',
    label: string,
    objectLabel: string,
    value: RecordChoice,
    options: { apiName: string; label: string }[],
    onChange: (value: RecordChoice) => void,
  ) => {
    // The current object stays selectable while the list loads.
    const known = options.some((o) => o.apiName === value.objectApiName);
    const all =
      known || !value.objectApiName
        ? options
        : [{ apiName: value.objectApiName, label: value.objectApiName }, ...options];
    const chosen = all.find((o) => o.apiName === value.objectApiName);
    return field(
      key,
      label,
      <div className="flex flex-col gap-1.5">
        <select
          className={inputClass}
          aria-label={objectLabel}
          value={value.objectApiName}
          onChange={(e) => onChange({ objectApiName: e.target.value, record: null })}
        >
          <option value="">{t('none')}</option>
          {all.map((o) => (
            <option key={o.apiName} value={o.apiName}>
              {o.label}
            </option>
          ))}
        </select>
        {chosen && (
          <LookupInput
            id={id(key)}
            labelId={`${id(key)}-label`}
            relatedObject={{
              apiName: chosen.apiName,
              labelJa: chosen.label,
              labelEn: chosen.label,
              readable: true,
            }}
            value={value.record}
            onChange={(record) => onChange({ ...value, record })}
            disabled={pending}
            invalid={errors[key] !== undefined}
            describedBy={errors[key] ? `${id(key)}-error` : undefined}
            required={false}
          />
        )}
      </div>,
    );
  };

  const dateType = values.allDay ? 'date' : 'datetime-local';
  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-2.5"
      aria-label={t(
        activity
          ? kind === 'task'
            ? 'editTask'
            : 'editEvent'
          : kind === 'task'
            ? 'newTask'
            : 'newEvent',
      )}
      data-testid={`activity-form-${kind}`}
      noValidate
    >
      {field(
        'subject',
        t('subject'),
        <input
          id={id('subject')}
          type="text"
          className={inputClass}
          value={values.subject}
          maxLength={ACTIVITY_LIMITS.subjectMaxLength}
          onChange={(e) => set({ subject: e.target.value }, 'subject')}
          aria-required
          {...invalid('subject')}
        />,
        true,
      )}
      {kind === 'task' ? (
        field(
          'dueDate',
          t('dueDate'),
          <input
            id={id('dueDate')}
            type="date"
            max="9999-12-31"
            className={inputClass}
            value={values.dueDate}
            onChange={(e) => set({ dueDate: e.target.value }, 'dueDate')}
            {...invalid('dueDate')}
          />,
        )
      ) : (
        <>
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              className="size-4"
              checked={values.allDay}
              onChange={(e) => {
                setValues((v) => toggleAllDay(v, e.target.checked));
                setErrors({});
              }}
            />
            {t('allDay')}
          </label>
          {field(
            'start',
            t(values.allDay ? 'startDate' : 'start'),
            <input
              id={id('start')}
              type={dateType}
              max={values.allDay ? '9999-12-31' : '9999-12-31T23:59'}
              className={inputClass}
              value={values.start}
              onChange={(e) => {
                const value = e.target.value;
                setValues((v) => setStart(v, value));
                setErrors(({ start: _s, end: _e, ...rest }) => rest);
              }}
              aria-required
              {...invalid('start')}
            />,
            true,
          )}
          {field(
            'end',
            t(values.allDay ? 'endDate' : 'end'),
            <input
              id={id('end')}
              type={dateType}
              max={values.allDay ? '9999-12-31' : '9999-12-31T23:59'}
              className={inputClass}
              value={values.end}
              onChange={(e) => set({ end: e.target.value }, 'end')}
              aria-required
              {...invalid('end')}
            />,
            true,
          )}
          {field(
            'location',
            t('location'),
            <input
              id={id('location')}
              type="text"
              className={inputClass}
              value={values.location}
              maxLength={ACTIVITY_LIMITS.locationMaxLength}
              onChange={(e) => set({ location: e.target.value }, 'location')}
              {...invalid('location')}
            />,
          )}
        </>
      )}
      {field(
        'assigneeId',
        t('assignee'),
        <SearchInput
          id={id('assigneeId')}
          labelId={`${id('assigneeId')}-label`}
          search={searchUsers}
          placeholder={t('userPlaceholder')}
          value={values.assignee}
          onChange={(assignee) => set({ assignee }, 'assigneeId')}
          disabled={pending}
          invalid={errors.assigneeId !== undefined}
          describedBy={errors.assigneeId ? `${id('assigneeId')}-error` : undefined}
          required
        />,
        true,
      )}
      {more && (
        <>
          {kind === 'task' && (
            <div className="grid grid-cols-2 gap-2.5">
              {field(
                'status',
                t('status'),
                select(
                  'status',
                  values.status,
                  TASK_STATUSES,
                  (s) => t(`statuses.${s}`),
                  (status) => set({ status }, 'status'),
                ),
              )}
              {field(
                'priority',
                t('priority'),
                select(
                  'priority',
                  values.priority,
                  TASK_PRIORITIES,
                  (p) => t(`priorities.${p}`),
                  (priority) => set({ priority }, 'priority'),
                ),
              )}
            </div>
          )}
          {recordField(
            'relatedId',
            t('related'),
            t('relatedObject'),
            values.related,
            (objects ?? []).map((o) => ({
              apiName: o.apiName,
              label: localizedLabel(o, locale),
            })),
            (related) => set({ related }, 'relatedId'),
          )}
          {recordField(
            'whoId',
            t('who'),
            t('whoObject'),
            values.who,
            // Only the objects the user can read.
            ACTIVITY_WHO_OBJECTS.filter((o) => objects?.some((x) => x.apiName === o)).map((o) => ({
              apiName: o,
              label: t(`whoObjects.${o}`),
            })),
            (who) => set({ who: who.objectApiName ? who : NO_RECORD }, 'whoId'),
          )}
          {field(
            'description',
            t('description'),
            <textarea
              id={id('description')}
              className={`${inputClass} min-h-20 resize-y py-2`}
              value={values.description}
              maxLength={ACTIVITY_LIMITS.descriptionMaxLength}
              onChange={(e) => set({ description: e.target.value }, 'description')}
              {...invalid('description')}
            />,
          )}
        </>
      )}
      {formError && (
        <p role="alert" className="m-0 text-[13px] text-destructive">
          {formError}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!expanded && (
          <button
            type="button"
            className="mr-auto text-[13px] text-primary hover:underline"
            aria-expanded={more}
            onClick={() => setMore((m) => !m)}
          >
            {more ? t('less') : t('more')}
          </button>
        )}
        {onCancel && (
          <button type="button" className={buttonClass} disabled={pending} onClick={onCancel}>
            {tCommon('cancel')}
          </button>
        )}
        <button
          type="submit"
          className={primaryButtonClass}
          disabled={pending || (activity !== null && !dirty)}
        >
          {activity
            ? pending
              ? tCommon('saving')
              : tCommon('save')
            : pending
              ? t('adding')
              : t('add')}
        </button>
      </div>
    </form>
  );
}
