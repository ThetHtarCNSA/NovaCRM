'use client';

import {
  COUNT_MEASURE,
  isReportDateField,
  type RecordDescribeField,
  type RecordObjectDescribe,
  type Report,
  REPORT_CHART_TYPES,
  REPORT_DATE_UNITS,
  REPORT_FORMATS,
  REPORT_LIMITS,
  REPORT_SUMMARY_FUNCTIONS,
  type ReportChartType,
  type ReportDateUnit,
  type ReportResult,
  type ReportSummaryFunction,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { useCurrentUser } from '@/components/current-user';
import { ColumnEditor } from '@/components/records/list/column-editor';
import { FilterEditor } from '@/components/records/list/filter-editor';
import {
  buttonClass,
  cardClass,
  inputClass,
  labelClass,
  primaryButtonClass,
} from '@/components/setup/styles';
import { XIcon } from '@/components/ui/icons';
import { Link, useRouter } from '@/i18n/navigation';
import { type ApiFailure, apiRequest } from '@/lib/api-error';
import { setFlashMessage } from '@/lib/flash-message';
import { localizedLabel } from '@/lib/labels';
import { filterLogicProblem } from '@/lib/list-view';
import {
  chartMeasures,
  definitionBody,
  nextSummary,
  reportBody,
  reportFieldChoices,
  type ReportForm,
  reportForm,
  reportName,
  reportPath,
  REPORTS_PATH,
  type ReportTarget,
  reportTypeLabel,
} from '@/lib/report';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';
import { cn } from '@/lib/utils';
import { ReportResultView } from './report-result';

type Props = {
  target: ReportTarget;
  main: RecordObjectDescribe;
  parent: RecordObjectDescribe | null;
  /** The report to edit, or to copy (`copy`); null = a new one. */
  report: Report | null;
  copy: boolean;
};

/** Report builder: settings on the left, the preview (POST /reports/run) on the right. */
export function ReportBuilder({ target, main, parent, report, copy }: Props) {
  const t = useTranslations('Reports');
  const tList = useTranslations('ListView');
  const tCommon = useTranslations('Common');
  const tForm = useTranslations('RecordForm');
  const locale = useLocale();
  const router = useRouter();
  const me = useCurrentUser();
  const id = useId();
  const choices = useMemo(() => reportFieldChoices(main, parent), [main, parent]);
  const [start] = useState<ReportForm>(() => {
    const form = reportForm(report, main, parent);
    if (!report || !copy) return form;
    const name = t('copyName', { name: reportName(report, locale) });
    return {
      ...form,
      name: name.slice(0, REPORT_LIMITS.nameMaxLength),
      nameEn: '',
      folder: 'private',
    };
  });
  const [form, setForm] = useState(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [, setDragging] = useState(false);
  const [preview, setPreview] = useState<{ result: ReportResult; body: string } | null>(null);
  const [running, setRunning] = useState(false);
  const logicProblem = filterLogicProblem(form, locale);
  const dirty = !saved && JSON.stringify(form) !== JSON.stringify(start);
  useUnsavedChangesGuard(dirty, tForm('discardConfirm'));

  const summary = form.format === 'summary';
  const definition = JSON.stringify(definitionBody(form, target, choices));
  const stale = preview !== null && preview.body !== definition;

  const change = (next: Partial<ReportForm>) => {
    setForm((f) => ({ ...f, ...next }));
    setErrors({});
    setFormError(null);
  };
  const fail = (error: ApiFailure) => {
    setErrors(error.fieldErrors);
    const detail = Object.entries(error.fieldErrors)
      .filter(([path]) => !path.startsWith('conditions.') && path !== 'name' && path !== 'logic')
      .map(([, text]) => text);
    const message =
      error.code === 'NETWORK'
        ? tCommon('networkError')
        : (error.message ?? tCommon('unknownError'));
    setFormError([message, ...new Set(detail)].join(' '));
  };

  /** What the browser can tell without asking the API. */
  function problem(): string | null {
    if (form.conditions.some((c) => c.field === '')) return tList('chooseEveryField');
    if (summary && form.groupings.every((g) => g.field === '')) return t('chooseGroup');
    return logicProblem;
  }

  async function runPreview(): Promise<void> {
    const found = problem();
    if (found) return setFormError(found);
    setRunning(true);
    setFormError(null);
    const result = await apiRequest<ReportResult>('POST', `/reports/run?locale=${locale}`, {
      locale,
      body: JSON.parse(definition) as unknown,
    });
    setRunning(false);
    if (result.ok) setPreview({ result: result.data, body: definition });
    else fail(result.error);
  }

  // The first preview: a new report shows its default columns, an old one itself.
  useEffect(() => {
    if (start.conditions.every((c) => c.problem === null)) void runPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (form.name.trim() === '') return setErrors({ name: tForm('errors.FIELD_REQUIRED') });
    const found = problem();
    if (found) return setFormError(found);
    setSaving(true);
    setFormError(null);
    const body = reportBody(form, target, choices);
    const update = report && !copy;
    const result = update
      ? await apiRequest<Report>('PUT', reportPath(report.id), { locale, body })
      : await apiRequest<Report>('POST', '/reports', { locale, body });
    setSaving(false);
    if (!result.ok) return fail(result.error);
    setSaved(true);
    setFlashMessage(t('saved', { name: reportName(result.data, locale) }));
    router.push(reportPath(result.data.id));
    router.refresh();
  }

  const options = (fields: readonly RecordDescribeField[]) =>
    fields.map((f) => (
      <option key={f.apiName} value={f.apiName}>
        {localizedLabel(f, locale)}
      </option>
    ));
  const field = (key: string, label: string, control: (inputId: string) => ReactNode) => (
    <div className={`${labelClass} min-w-0 grow basis-40`}>
      <label htmlFor={`${id}-${key}`}>{label}</label>
      {control(`${id}-${key}`)}
      {errors[key] && <p className="m-0 text-xs text-destructive">{errors[key]}</p>}
    </div>
  );
  const input = (key: 'name' | 'nameEn' | 'description', label: string, maxLength: number) =>
    field(key, label, (inputId) => (
      <input
        id={inputId}
        className={inputClass}
        value={form[key]}
        maxLength={maxLength}
        disabled={saving}
        autoComplete="off"
        aria-invalid={errors[key] ? true : undefined}
        onChange={(e) => change({ [key]: e.target.value })}
      />
    ));
  const measureLabel = (measure: string) => {
    if (measure === COUNT_MEASURE) return t('count');
    const s = form.summaries.find((x) => `${x.fn}:${x.field}` === measure)!;
    const target = choices.summary.find((f) => f.apiName === s.field);
    return t('summaryLabel', {
      field: target ? localizedLabel(target, locale) : s.field,
      fn: t(`functions.${s.fn}`),
    });
  };
  const measures = chartMeasures(form);
  const typeLabel = reportTypeLabel({ object: main, parent, join: target.join }, locale, t);

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-start gap-4 p-5">
      <form
        onSubmit={onSubmit}
        noValidate
        data-testid="report-builder"
        className={`${cardClass} flex max-w-full flex-[1_1_400px] flex-col gap-5 p-5`}
      >
        <div>
          <h1 className="m-0 text-xl font-bold">
            {report && !copy ? t('editTitle') : t('newTitle')}
          </h1>
          <p className="mt-1 mb-0 text-[13px] text-muted-foreground">
            {t('type')}: <strong data-testid="report-type">{typeLabel}</strong>
            {!report && (
              <>
                {' '}
                <Link href={`${REPORTS_PATH}/new`} className="text-primary hover:underline">
                  {t('changeType')}
                </Link>
              </>
            )}
          </p>
        </div>
        {formError && (
          <p
            role="alert"
            className="m-0 rounded-md bg-[#FEF2F2] px-3 py-2.5 text-[13px] text-[#B91C1C]"
          >
            {formError}
          </p>
        )}
        <div className="flex flex-wrap gap-3 *:basis-full">
          {input('name', t('name'), REPORT_LIMITS.nameMaxLength)}
          {input('nameEn', t('nameEn'), REPORT_LIMITS.nameMaxLength)}
          {input('description', t('description'), REPORT_LIMITS.descriptionMaxLength)}
          <div className="flex flex-wrap gap-3">
            {me?.isAdmin &&
              field('folder', t('folder'), (inputId) => (
                <select
                  id={inputId}
                  className={inputClass}
                  value={form.folder}
                  disabled={saving}
                  onChange={(e) => change({ folder: e.target.value as ReportForm['folder'] })}
                >
                  <option value="private">{t('private')}</option>
                  <option value="public">{t('public')}</option>
                </select>
              ))}
            {field('format', t('format'), (inputId) => (
              <select
                id={inputId}
                className={inputClass}
                value={form.format}
                disabled={saving}
                onChange={(e) => change({ format: e.target.value as ReportForm['format'] })}
              >
                {REPORT_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {t(f)}
                  </option>
                ))}
              </select>
            ))}
          </div>
        </div>

        {summary && (
          <Section title={t('groupings')}>
            {form.groupings.map((g, i) => {
              const chosen = choices.group.find((f) => f.apiName === g.field);
              const set = (next: Partial<typeof g>) =>
                change({
                  groupings: form.groupings.map((x, j) => (i === j ? { ...x, ...next } : x)),
                });
              return (
                <div key={i} className="flex flex-wrap gap-3">
                  {field(`group${i}`, i === 0 ? t('group1') : t('group2'), (inputId) => (
                    <select
                      id={inputId}
                      className={inputClass}
                      value={g.field}
                      disabled={saving}
                      onChange={(e) => set({ field: e.target.value })}
                    >
                      <option value="">{t('none')}</option>
                      {options(choices.group)}
                    </select>
                  ))}
                  {chosen &&
                    isReportDateField(chosen) &&
                    field(`unit${i}`, t('dateUnit', { number: i + 1 }), (inputId) => (
                      <select
                        id={inputId}
                        className={inputClass}
                        value={g.dateUnit}
                        disabled={saving}
                        onChange={(e) => set({ dateUnit: e.target.value as ReportDateUnit })}
                      >
                        {REPORT_DATE_UNITS.map((u) => (
                          <option key={u} value={u}>
                            {t(`units.${u}`)}
                          </option>
                        ))}
                      </select>
                    ))}
                </div>
              );
            })}
          </Section>
        )}

        <Section title={t('summaries')} hint={t('summaryHint')}>
          {choices.summary.length === 0 && (
            <p className="m-0 text-[13px] text-muted-foreground">{t('noSummaryFields')}</p>
          )}
          {form.summaries.map((s, i) => {
            const set = (next: Partial<typeof s>) =>
              change({
                summaries: form.summaries.map((x, j) => (i === j ? { ...x, ...next } : x)),
              });
            return (
              <div key={i} className="flex gap-2">
                <select
                  className={cn(inputClass, 'min-w-0 flex-1')}
                  aria-label={t('summaryField', { number: i + 1 })}
                  value={s.field}
                  disabled={saving}
                  onChange={(e) => set({ field: e.target.value })}
                >
                  {options(choices.summary)}
                </select>
                <select
                  className={cn(inputClass, 'w-28 shrink-0')}
                  aria-label={t('summaryFn', { number: i + 1 })}
                  value={s.fn}
                  disabled={saving}
                  onChange={(e) => set({ fn: e.target.value as ReportSummaryFunction })}
                >
                  {REPORT_SUMMARY_FUNCTIONS.map((fn) => (
                    <option key={fn} value={fn}>
                      {t(`functions.${fn}`)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={cn(buttonClass, 'size-[38px] shrink-0 px-0')}
                  aria-label={t('removeSummary', { number: i + 1 })}
                  disabled={saving}
                  onClick={() => change({ summaries: form.summaries.filter((_, j) => j !== i) })}
                >
                  <XIcon className="size-4" />
                </button>
              </div>
            );
          })}
          {choices.summary.length > 0 && (
            <div>
              <button
                type="button"
                className={buttonClass}
                disabled={saving || nextSummary(form, choices.summary) === null}
                onClick={() => {
                  const next = nextSummary(form, choices.summary);
                  if (next) change({ summaries: [...form.summaries, next] });
                }}
              >
                + {t('addSummary')}
              </button>
            </div>
          )}
        </Section>

        {summary && (
          <Section title={t('chart')}>
            <div className="flex flex-wrap gap-3">
              {field('chart', t('chartType'), (inputId) => (
                <select
                  id={inputId}
                  className={inputClass}
                  value={form.chartType}
                  disabled={saving}
                  onChange={(e) => change({ chartType: e.target.value as ReportChartType | '' })}
                >
                  <option value="">{t('none')}</option>
                  {REPORT_CHART_TYPES.map((c) => (
                    <option key={c} value={c}>
                      {t(`chartTypes.${c}`)}
                    </option>
                  ))}
                </select>
              ))}
              {form.chartType !== '' &&
                field('measure', t('measure'), (inputId) => (
                  <select
                    id={inputId}
                    className={inputClass}
                    value={measures.includes(form.measure) ? form.measure : COUNT_MEASURE}
                    disabled={saving}
                    onChange={(e) => change({ measure: e.target.value })}
                  >
                    {measures.map((m) => (
                      <option key={m} value={m}>
                        {measureLabel(m)}
                      </option>
                    ))}
                  </select>
                ))}
            </div>
          </Section>
        )}

        <Section title={t('filter')}>
          <FilterEditor
            conditions={form.conditions}
            logic={form.logic}
            choices={choices.filter}
            disabled={saving}
            errors={errors}
            logicProblem={logicProblem}
            onChange={change}
          />
        </Section>
        <Section title={t('columns')}>
          <ColumnEditor
            columns={form.columns}
            choices={choices.column}
            disabled={saving}
            onChange={(columns) => change({ columns })}
            onDragging={setDragging}
          />
        </Section>
        <Section title={t('order')}>
          <div className="flex flex-wrap gap-3">
            {field('sort', tList('sortField'), (inputId) => (
              <select
                id={inputId}
                className={inputClass}
                value={form.sortField}
                disabled={saving}
                onChange={(e) => change({ sortField: e.target.value })}
              >
                <option value="">{tList('newestFirst')}</option>
                {options(choices.sort)}
              </select>
            ))}
            {field('dir', tList('sortDir'), (inputId) => (
              <select
                id={inputId}
                className={inputClass}
                value={form.sortDir}
                disabled={saving || !form.sortField}
                onChange={(e) => change({ sortDir: e.target.value as 'asc' | 'desc' })}
              >
                <option value="asc">{tList('asc')}</option>
                <option value="desc">{tList('desc')}</option>
              </select>
            ))}
          </div>
        </Section>
        <div className="flex justify-end gap-2 border-t border-[#E5E5E5] pt-4">
          <Link href={report ? reportPath(report.id) : REPORTS_PATH} className={buttonClass}>
            {tCommon('cancel')}
          </Link>
          <button type="submit" className={primaryButtonClass} disabled={saving}>
            {saving ? tCommon('saving') : tCommon('save')}
          </button>
        </div>
      </form>

      <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="m-0 flex-1 text-lg font-bold">{t('preview')}</h2>
          <button
            type="button"
            className={stale ? primaryButtonClass : buttonClass}
            disabled={running}
            onClick={() => void runPreview()}
          >
            {running ? t('running') : t('refreshPreview')}
          </button>
        </div>
        {stale && !running && <p className="m-0 text-[13px] text-[#92400E]">{t('previewStale')}</p>}
        {preview && <ReportResultView result={preview.result} />}
      </div>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="m-0 text-sm font-bold">{title}</h3>
      {hint && <p className="m-0 text-xs text-muted-foreground">{hint}</p>}
      {children}
    </section>
  );
}
