'use client';

import { type Dashboard, DASHBOARD_LIMITS, type ReportSummary } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useCurrentUser } from '@/components/current-user';
import {
  buttonClass,
  cardClass,
  inputClass,
  labelClass,
  primaryButtonClass,
} from '@/components/setup/styles';
import { Link, useRouter } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import {
  componentErrors,
  type ComponentForm,
  dashboardBody,
  type DashboardForm,
  dashboardForm,
  dashboardName,
  dashboardPath,
  DASHBOARDS_PATH,
} from '@/lib/dashboard';
import { addItem, removeItem, replaceItem } from '@/lib/dashboard-grid';
import { setFlashMessage } from '@/lib/flash-message';
import { reportName } from '@/lib/report';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';
import { ComponentDialog, type ComponentSettings } from './component-dialog';
import { GridEditor } from './grid-editor';

type Props = {
  /** null = a new one. */
  dashboard: Dashboard | null;
  reports: ReportSummary[];
};

/** Creates or edits a dashboard: its name, and the components on the grid. */
export function DashboardBuilder({ dashboard, reports }: Props) {
  const t = useTranslations('Dashboards');
  const tReports = useTranslations('Reports');
  const tCommon = useTranslations('Common');
  const tForm = useTranslations('RecordForm');
  const locale = useLocale();
  const router = useRouter();
  const me = useCurrentUser();
  const id = useId();
  const [start] = useState(() => dashboardForm(dashboard));
  const [form, setForm] = useState(start);
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  /** The component in the dialog; 'new' = a new one. */
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const counter = useRef(0);
  const dirty = !saved && JSON.stringify(form) !== JSON.stringify(start);
  useUnsavedChangesGuard(dirty, tForm('discardConfirm'));

  const { components } = form;
  const full = components.length >= DASHBOARD_LIMITS.maxComponents;
  const change = (next: Partial<DashboardForm>) => {
    setForm((f) => ({ ...f, ...next }));
    setFormError(null);
  };
  const reportNameOf = (reportId: string) => {
    const report = reports.find((r) => r.id === reportId);
    return report ? reportName(report, locale) : null;
  };

  function saveComponent(settings: ComponentSettings) {
    const current = components.find((c) => c.key === editing);
    if (current) {
      change({ components: replaceItem(components, { ...current, ...settings }) });
      setErrors(({ [current.key]: _fixed, ...rest }) => rest);
    } else {
      const added = { ...settings, key: `new-${++counter.current}`, id: null };
      change({ components: addItem<ComponentForm>(components, added) });
    }
    setEditing(null);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (form.name.trim() === '') return setNameError(tForm('errors.FIELD_REQUIRED'));
    if (components.length === 0) return setFormError(t('noComponents'));
    const missing = components.filter((c) => c.reportId === '');
    if (missing.length > 0) {
      setErrors(Object.fromEntries(missing.map((c) => [c.key, t('chooseReport')])));
      return setFormError(t('fixComponents'));
    }
    setSaving(true);
    setFormError(null);
    setErrors({});
    const body = dashboardBody(form);
    const result = dashboard
      ? await apiRequest<Dashboard>('PUT', dashboardPath(dashboard.id), { locale, body })
      : await apiRequest<Dashboard>('POST', DASHBOARDS_PATH, { locale, body });
    setSaving(false);
    if (!result.ok) {
      const { error } = result;
      setErrors(componentErrors(form, error.fieldErrors));
      setNameError(error.fieldErrors.name ?? null);
      return setFormError(
        error.code === 'NETWORK'
          ? tCommon('networkError')
          : (error.message ?? tCommon('unknownError')),
      );
    }
    setSaved(true);
    setFlashMessage(t('saved', { name: dashboardName(result.data, locale) }));
    router.push(dashboardPath(result.data.id));
    router.refresh();
  }

  const input = (key: 'name' | 'nameEn' | 'description', maxLength: number) => (
    <div className={`${labelClass} min-w-0 flex-[1_1_220px]`}>
      <label htmlFor={`${id}-${key}`}>{t(key)}</label>
      <input
        id={`${id}-${key}`}
        className={inputClass}
        value={form[key]}
        maxLength={maxLength}
        disabled={saving}
        autoComplete="off"
        aria-invalid={key === 'name' && nameError ? true : undefined}
        onChange={(e) => {
          change({ [key]: e.target.value });
          if (key === 'name') setNameError(null);
        }}
      />
      {key === 'name' && nameError && <p className="m-0 text-xs text-destructive">{nameError}</p>}
    </div>
  );

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      noValidate
      data-testid="dashboard-builder"
      className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 p-5"
    >
      <section className={`${cardClass} flex flex-col gap-4 px-5 py-4`}>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="m-0 flex-1 text-xl font-bold">{t(dashboard ? 'editTitle' : 'new')}</h1>
          <Link
            href={dashboard ? dashboardPath(dashboard.id) : DASHBOARDS_PATH}
            className={buttonClass}
          >
            {tCommon('cancel')}
          </Link>
          <button type="submit" className={primaryButtonClass} disabled={saving}>
            {tCommon(saving ? 'saving' : 'save')}
          </button>
        </div>
        {formError && (
          <p
            role="alert"
            className="m-0 rounded-md bg-[#FEF2F2] px-3 py-2.5 text-[13px] text-[#B91C1C]"
          >
            {formError}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          {input('name', DASHBOARD_LIMITS.nameMaxLength)}
          {input('nameEn', DASHBOARD_LIMITS.nameMaxLength)}
          {input('description', DASHBOARD_LIMITS.descriptionMaxLength)}
          {me?.isAdmin && (
            <div className={`${labelClass} w-44`}>
              <label htmlFor={`${id}-folder`}>{tReports('folder')}</label>
              <select
                id={`${id}-folder`}
                className={inputClass}
                value={form.folder}
                disabled={saving}
                onChange={(e) => change({ folder: e.target.value as DashboardForm['folder'] })}
              >
                <option value="private">{tReports('private')}</option>
                <option value="public">{tReports('public')}</option>
              </select>
            </div>
          )}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 text-base font-bold">
          {t('components', { count: components.length, max: DASHBOARD_LIMITS.maxComponents })}
        </h2>
        <button
          type="button"
          className={buttonClass}
          disabled={saving || full}
          onClick={() => setEditing('new')}
        >
          + {t('addComponent')}
        </button>
        <p className="m-0 text-[13px] text-muted-foreground">{t('arrangeHint')}</p>
      </div>
      {components.length === 0 ? (
        <p className="m-0 rounded-lg border-2 border-dashed border-[#C9C7C5] px-5 py-10 text-center text-sm text-muted-foreground">
          {t('noComponents')}
        </p>
      ) : (
        <GridEditor
          components={components}
          errors={errors}
          disabled={saving}
          reportNameOf={reportNameOf}
          onChange={(next) => change({ components: next })}
          onEdit={setEditing}
          onRemove={(key) => change({ components: removeItem(components, key) })}
        />
      )}
      {editing !== null && (
        <ComponentDialog
          key={editing}
          component={components.find((c) => c.key === editing) ?? null}
          reports={reports}
          folder={form.folder}
          onClose={() => setEditing(null)}
          onSave={saveComponent}
        />
      )}
    </form>
  );
}
