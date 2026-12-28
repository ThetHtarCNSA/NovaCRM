'use client';

import {
  DASHBOARD_COMPONENT_TYPES,
  DASHBOARD_LIMITS,
  type DashboardComponentType,
  type RecordDescribeField,
  type RecordObjectDescribe,
  REPORT_SUMMARY_FUNCTIONS,
  type ReportFolder,
  type ReportSummary,
  type ReportSummaryFunction,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { buttonClass, inputClass, labelClass, primaryButtonClass } from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { apiRequest } from '@/lib/api-error';
import { type ComponentForm, measureOf, measureParts, reportChoices } from '@/lib/dashboard';
import { localizedLabel } from '@/lib/labels';
import { reportFieldChoices, reportName } from '@/lib/report';

export type ComponentSettings = Pick<
  ComponentForm,
  'type' | 'title' | 'titleEn' | 'reportId' | 'measure'
>;

type Props = {
  /** null = a new component. */
  component: ComponentSettings | null;
  reports: ReportSummary[];
  folder: ReportFolder;
  onClose: () => void;
  onSave: (settings: ComponentSettings) => void;
};

/** What a component shows: type, report, value and title. */
export function ComponentDialog({ component, reports, folder, onClose, onSave }: Props) {
  const t = useTranslations('Dashboards');
  const tReports = useTranslations('Reports');
  const tCommon = useTranslations('Common');
  const tForm = useTranslations('RecordForm');
  const locale = useLocale();
  const id = useId();
  const [type, setType] = useState<DashboardComponentType>(component?.type ?? 'kpi');
  const [reportId, setReportId] = useState(component?.reportId ?? '');
  const [title, setTitle] = useState(component?.title ?? '');
  const [titleEn, setTitleEn] = useState(component?.titleEn ?? '');
  const [measure, setMeasure] = useState(component?.measure ?? 'count');
  const [errors, setErrors] = useState<{ reportId?: string; title?: string }>({});
  const [numbers, setNumbers] = useState<{ object: string; fields: RecordDescribeField[] }>();

  const choices = reportChoices(reports, type, folder);
  const report = choices.find((r) => r.id === reportId);
  const object = report?.object.apiName;
  const { fn, field } = measureParts(measure);

  useEffect(() => {
    if (!object) return;
    let stale = false;
    void apiRequest<RecordObjectDescribe>(
      'GET',
      `/records/${encodeURIComponent(object)}/describe`,
      { locale },
    ).then((r) => {
      if (!stale && r.ok) {
        setNumbers({ object, fields: reportFieldChoices(r.data, null).summary });
      }
    });
    return () => {
      stale = true;
    };
  }, [object, locale]);
  const fields = numbers && numbers.object === object ? numbers.fields : [];

  function chooseReport(next: string) {
    const chosen = reports.find((r) => r.id === next);
    // The title follows the report until the user has typed one.
    if (chosen && (title === '' || title === report?.name)) {
      setTitle(chosen.name.slice(0, DASHBOARD_LIMITS.titleMaxLength));
      setTitleEn((chosen.nameEn ?? '').slice(0, DASHBOARD_LIMITS.titleMaxLength));
    }
    if (chosen?.object.apiName !== object) setMeasure('count');
    setReportId(next);
    setErrors({});
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The dialog is inside the builder's form in the React tree.
    event.stopPropagation();
    const required = tForm('errors.FIELD_REQUIRED');
    const found = {
      ...(report ? {} : { reportId: required }),
      ...(title.trim() ? {} : { title: required }),
    };
    if (Object.keys(found).length > 0) return setErrors(found);
    onSave({ type, reportId, title: title.trim(), titleEn: titleEn.trim(), measure });
  }

  const error = (text: string | undefined) =>
    text && <p className="m-0 text-xs text-destructive">{text}</p>;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent closeLabel={tCommon('close')} className="sm:max-w-lg">
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t(component ? 'editComponentTitle' : 'addComponent')}</DialogTitle>
            <DialogDescription>{t('componentHint')}</DialogDescription>
          </DialogHeader>
          <div className={labelClass}>
            <label htmlFor={`${id}-type`}>{t('type')}</label>
            <select
              id={`${id}-type`}
              className={inputClass}
              value={type}
              onChange={(e) => {
                const next = e.target.value as DashboardComponentType;
                setType(next);
                setMeasure(measureOf(next, fn, field));
              }}
            >
              {DASHBOARD_COMPONENT_TYPES.map((x) => (
                <option key={x} value={x}>
                  {t(`types.${x}`)}
                </option>
              ))}
            </select>
          </div>
          <div className={labelClass}>
            <label htmlFor={`${id}-report`}>{t('report')}</label>
            <select
              id={`${id}-report`}
              className={inputClass}
              value={report ? reportId : ''}
              aria-invalid={errors.reportId ? true : undefined}
              onChange={(e) => chooseReport(e.target.value)}
            >
              <option value="">{t('chooseReport')}</option>
              {choices.map((r) => (
                <option key={r.id} value={r.id}>
                  {reportName(r, locale)}
                </option>
              ))}
            </select>
            {error(errors.reportId)}
            <p className="m-0 text-xs text-muted-foreground">
              {t(folder === 'public' ? 'reportHintPublic' : 'reportHint')}
            </p>
          </div>
          {type !== 'table' && (
            <div className="flex gap-3">
              <div className={`${labelClass} min-w-0 flex-1`}>
                <label htmlFor={`${id}-field`}>{t('value')}</label>
                <select
                  id={`${id}-field`}
                  className={inputClass}
                  value={field}
                  onChange={(e) => setMeasure(measureOf(type, fn, e.target.value))}
                >
                  <option value="">{tReports('count')}</option>
                  {field !== '' && !fields.some((f) => f.apiName === field) && (
                    <option value={field}>{field}</option>
                  )}
                  {fields.map((f) => (
                    <option key={f.apiName} value={f.apiName}>
                      {localizedLabel(f, locale)}
                    </option>
                  ))}
                </select>
              </div>
              {field !== '' && (
                <div className={`${labelClass} w-32`}>
                  <label htmlFor={`${id}-fn`}>{t('fn')}</label>
                  <select
                    id={`${id}-fn`}
                    className={inputClass}
                    value={fn}
                    onChange={(e) =>
                      setMeasure(measureOf(type, e.target.value as ReportSummaryFunction, field))
                    }
                  >
                    {REPORT_SUMMARY_FUNCTIONS.filter((f) => type !== 'donut' || f === 'sum').map(
                      (f) => (
                        <option key={f} value={f}>
                          {tReports(`functions.${f}`)}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              )}
            </div>
          )}
          <div className={labelClass}>
            <label htmlFor={`${id}-title`}>{t('componentTitle')}</label>
            <input
              id={`${id}-title`}
              className={inputClass}
              value={title}
              maxLength={DASHBOARD_LIMITS.titleMaxLength}
              autoComplete="off"
              aria-invalid={errors.title ? true : undefined}
              onChange={(e) => setTitle(e.target.value)}
            />
            {error(errors.title)}
          </div>
          <div className={labelClass}>
            <label htmlFor={`${id}-title-en`}>{t('componentTitleEn')}</label>
            <input
              id={`${id}-title-en`}
              className={inputClass}
              value={titleEn}
              maxLength={DASHBOARD_LIMITS.titleMaxLength}
              autoComplete="off"
              onChange={(e) => setTitleEn(e.target.value)}
            />
          </div>
          <DialogFooter>
            <button type="button" className={buttonClass} onClick={onClose}>
              {tCommon('cancel')}
            </button>
            <button type="submit" className={primaryButtonClass}>
              {t(component ? 'apply' : 'add')}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
