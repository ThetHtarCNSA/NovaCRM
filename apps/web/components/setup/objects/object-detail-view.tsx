'use client';

import { getFieldType, type ObjectDetail, type PageLayoutSummary } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { Link, useRouter } from '@/i18n/navigation';
import { SETUP_OBJECTS_PATH } from '@/lib/auth-paths';
import { fieldPath, newFieldPath } from '@/lib/field-form';
import { localizedLabel, localizedPlural } from '@/lib/labels';
import { OBJECT_SETTING_GROUPS, OBJECT_TABS, type ObjectTab } from '@/lib/object-form';
import { isLayoutChanged, type LayoutRow, layoutRowsFrom } from '@/lib/page-layout';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';
import { cn } from '@/lib/utils';
import { buttonClass, cardClass, primaryButtonClass, tableClass } from '../styles';
import { type Status, StatusMessage } from '../status-message';
import { DeleteObjectDialog } from './delete-object-dialog';
import { LayoutEditor } from './layout-editor';

type Props = {
  object: ObjectDetail;
  initialTab: ObjectTab;
  initialStatus: Status | null;
};

const badgeClass = 'rounded-full px-2 py-0.5 text-xs';
const customBadge = `${badgeClass} bg-[#E6F4F1] text-[#0F5E54]`;
const standardBadge = `${badgeClass} bg-[#F3F3F3] text-[#3E3E3C]`;

/**
 * Object Manager > one object (prototype): header, then the tabs
 * 詳細 / 項目とリレーション / ページレイアウト. The selected tab is kept in the
 * URL (?tab=) so a reload stays on it.
 */
export function ObjectDetailView({ object, initialTab, initialStatus }: Props) {
  const t = useTranslations('ObjectDetail');
  const tm = useTranslations('ObjectManager');
  const locale = useLocale();
  const router = useRouter();
  const [tab, setTab] = useState<ObjectTab>(initialTab);
  const [status, setStatus] = useState<Status | null>(initialStatus);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const tabRefs = useRef<Partial<Record<ObjectTab, HTMLButtonElement | null>>>({});

  // Page layout: the saved rows and the edited copy (kept here, so switching
  // tabs can ask before throwing changes away).
  const [layout, setLayout] = useState<PageLayoutSummary | null>(object.layout);
  const savedRows = useMemo(
    () => layoutRowsFrom({ fields: object.fields, layout }),
    [object.fields, layout],
  );
  const [rows, setRows] = useState<LayoutRow[]>(savedRows);
  const dirty = isLayoutChanged(savedRows, rows);
  useUnsavedChangesGuard(dirty, t('discardConfirm'));

  const label = localizedLabel(object, locale);

  function selectTab(next: ObjectTab) {
    if (next === tab) return;
    if (dirty) {
      if (!window.confirm(t('discardConfirm'))) return;
      setRows(savedRows);
    }
    setTab(next);
    setStatus(null);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    url.searchParams.delete('status');
    window.history.replaceState(null, '', url);
  }

  /** Arrow keys move between tabs (WAI-ARIA tabs pattern). */
  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = OBJECT_TABS.indexOf(tab);
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    const next = OBJECT_TABS[(index + delta + OBJECT_TABS.length) % OBJECT_TABS.length]!;
    selectTab(next);
    tabRefs.current[next]?.focus();
  }

  const tabLabel: Record<ObjectTab, string> = {
    details: t('tabDetails'),
    fields: t('tabFields'),
    layout: t('tabLayout'),
  };

  return (
    <>
      <div>
        <Link href={SETUP_OBJECTS_PATH} className="text-[13px] text-primary hover:underline">
          ← {tm('back')}
        </Link>
      </div>
      <section className={`${cardClass} flex flex-wrap items-center gap-3 px-5 py-4`}>
        <div
          aria-hidden
          className="flex size-10 items-center justify-center rounded-lg font-bold text-white"
          style={{ background: object.color ?? '#0B5CAB' }}
        >
          {label.charAt(0)}
        </div>
        <div className="min-w-0 flex-[1_1_260px]">
          <div className="font-mono text-xs text-muted-foreground">{object.apiName}</div>
          <h1 className="m-0 text-xl font-bold">{label}</h1>
        </div>
        <span className={object.isCustom ? customBadge : standardBadge}>
          {object.isCustom ? tm('custom') : tm('standard')}
        </span>
      </section>

      <StatusMessage status={status} />

      <div
        role="tablist"
        aria-label={t('tabsLabel')}
        className="flex flex-wrap gap-1 border-b border-[#DDDBDA]"
      >
        {OBJECT_TABS.map((key) => {
          const selected = key === tab;
          return (
            <button
              key={key}
              ref={(el) => {
                tabRefs.current[key] = el;
              }}
              type="button"
              role="tab"
              id={`object-tab-${key}`}
              aria-selected={selected}
              aria-controls={`object-panel-${key}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => selectTab(key)}
              onKeyDown={onTabKeyDown}
              className={cn(
                'h-10 border-b-[3px] px-3.5 text-sm',
                selected
                  ? 'border-primary font-bold text-primary'
                  : 'border-transparent text-[#3E3E3C] hover:text-foreground',
              )}
            >
              {tabLabel[key]}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`object-panel-${tab}`}
        aria-labelledby={`object-tab-${tab}`}
        className="flex flex-col gap-4"
      >
        {tab === 'details' && <DetailsTab object={object} onDelete={() => setDeleteOpen(true)} />}
        {tab === 'fields' && <FieldsTab object={object} />}
        {tab === 'layout' && (
          <LayoutEditor
            object={object}
            saved={savedRows}
            rows={rows}
            onChange={setRows}
            onSaved={(saved) => {
              setLayout(saved);
              setRows(layoutRowsFrom({ fields: object.fields, layout: saved }));
            }}
            onStatus={setStatus}
          />
        )}
      </div>

      {object.isCustom && (
        <DeleteObjectDialog
          object={object}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          onDeleted={() => {
            setDeleteOpen(false);
            router.push(`${SETUP_OBJECTS_PATH}?deleted=${encodeURIComponent(label)}`);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

/** 詳細 tab: every setting, read-only, with Edit / Delete. */
function DetailsTab({ object, onDelete }: { object: ObjectDetail; onDelete: () => void }) {
  const t = useTranslations('ObjectDetail');
  const ts = useTranslations('ObjectSettings');
  const locale = useLocale();
  const yesNo = (v: boolean) => (v ? ts('yes') : ts('no'));

  const rows: { key: string; label: string; value: string }[] = [
    { key: 'label', label: ts('label'), value: localizedLabel(object, locale) },
    { key: 'pluralLabel', label: ts('pluralLabel'), value: localizedPlural(object, locale) },
    { key: 'labelJa', label: ts('labelJa'), value: object.labelJa },
    { key: 'labelEn', label: ts('labelEn'), value: object.labelEn },
    { key: 'apiName', label: ts('apiName'), value: object.apiName },
    { key: 'description', label: ts('description'), value: object.description || ts('none') },
    {
      key: 'recordName',
      label: ts('recordName'),
      value: locale === 'en' ? object.recordNameLabelEn : object.recordNameLabelJa,
    },
    {
      key: 'recordNameType',
      label: ts('recordNameType'),
      value:
        object.recordNameType === 'auto_number'
          ? `${ts('autoNumber')} (${object.autoNumberFormat ?? ''})`
          : ts('text'),
    },
    ...(object.recordNameType === 'auto_number'
      ? [
          {
            key: 'autoNumberNext',
            label: ts('autoNumberNext'),
            value: String(object.autoNumberNext),
          },
        ]
      : []),
    {
      key: 'helpType',
      label: ts('helpType'),
      value: object.helpType === 'url' ? (object.helpUrl ?? ts('none')) : ts('helpStandard'),
    },
    ...[...OBJECT_SETTING_GROUPS.optionalFeatures, ...OBJECT_SETTING_GROUPS.classification].map(
      (key) => ({ key, label: ts(key), value: yesNo(object[key]) }),
    ),
    {
      key: 'deploymentStatus',
      label: ts('deploymentStatus'),
      value: ts(object.deploymentStatus),
    },
    ...[...OBJECT_SETTING_GROUPS.search, ...OBJECT_SETTING_GROUPS.creationOptions].map((key) => ({
      key,
      label: ts(key),
      value: yesNo(object[key]),
    })),
  ];

  return (
    <section className={`${cardClass} flex flex-col gap-3 px-5 py-4`}>
      <div className="flex flex-wrap justify-end gap-2">
        <Link
          href={`${SETUP_OBJECTS_PATH}/${encodeURIComponent(object.apiName)}/edit`}
          className={buttonClass}
        >
          {t('edit')}
        </Link>
        {object.isCustom && (
          <button type="button" className={`${buttonClass} text-destructive`} onClick={onDelete}>
            {t('delete')}
          </button>
        )}
      </div>
      <dl
        className="m-0 grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-x-8 gap-y-2.5 text-[13px]"
        data-testid="object-details"
      >
        {rows.map((row) => (
          <div
            key={row.key}
            className="border-b border-[#EEE] pb-1.5"
            data-testid={`detail-${row.key}`}
          >
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="m-0 text-sm [overflow-wrap:anywhere]">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** 項目とリレーション tab: the object's fields, each linking to its detail page; New Custom Field. */
function FieldsTab({ object }: { object: ObjectDetail }) {
  const t = useTranslations('ObjectDetail');
  const tm = useTranslations('ObjectManager');
  const locale = useLocale();
  const fields = [...object.fields].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.apiName.localeCompare(b.apiName),
  );
  return (
    <>
      <section className={`${cardClass} flex flex-wrap items-center gap-3 px-5 py-4`}>
        <div className="min-w-0 flex-[1_1_300px]">
          <h2 className="m-0 text-base font-bold">{t('tabFields')}</h2>
          <p className="mt-1 mb-0 text-[13px] text-muted-foreground">{t('fieldsDescription')}</p>
        </div>
        <Link href={newFieldPath(object.apiName)} className={primaryButtonClass}>
          + {t('newField')}
        </Link>
      </section>
      <section className={`${cardClass} overflow-x-auto`}>
        <table className={`${tableClass} min-w-[680px]`} data-testid="fields-table">
          <thead>
            <tr>
              <th scope="col">{t('fieldLabel')}</th>
              <th scope="col">{t('fieldApiName')}</th>
              <th scope="col">{t('dataType')}</th>
              <th scope="col">{t('required')}</th>
              <th scope="col">{t('kind')}</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.id} data-testid={`field-row-${f.apiName}`}>
                <th scope="row" className="font-semibold">
                  <Link
                    href={fieldPath(object.apiName, f.apiName)}
                    className="text-primary hover:underline"
                  >
                    {localizedLabel(f, locale)}
                  </Link>
                </th>
                <td className="font-mono">{f.apiName}</td>
                <td>{getFieldType(f.type).label[locale === 'en' ? 'en' : 'ja']}</td>
                <td>{f.required ? '✓' : '—'}</td>
                <td>
                  <span className={f.isCustom ? customBadge : standardBadge}>
                    {f.isCustom ? tm('custom') : tm('standard')}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
