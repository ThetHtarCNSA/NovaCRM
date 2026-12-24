'use client';

import {
  canTrackHistory,
  FIELD_TYPES,
  type FieldDetail,
  type ObjectDetail,
  type ObjectSummary,
  USER_OBJECT,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link, useRouter } from '@/i18n/navigation';
import { SETUP_OBJECTS_PATH } from '@/lib/auth-paths';
import {
  fieldPath,
  fieldsTabPath,
  formulaHasDecimals,
  rollUpRelationshipLabel,
  rollUpRelationships,
} from '@/lib/field-form';
import { localizedLabel } from '@/lib/labels';
import { buttonClass, cardClass, tableClass } from '../styles';
import { type Status, StatusMessage } from '../status-message';
import { DeleteFieldDialog } from './delete-field-dialog';
import { RollUpRecalcPanel } from './roll-up-recalc-panel';

type Props = {
  object: ObjectDetail;
  objects: ObjectSummary[];
  field: FieldDetail;
  initialStatus: Status | null;
};

type Row = { key: string; label: string; value: string };

/**
 * Field detail page (prototype "カスタム項目の定義の詳細"): every setting,
 * the field-level security by profile, Edit, and Delete (custom fields only).
 */
export function FieldDetailView({ object, objects, field, initialStatus }: Props) {
  const t = useTranslations('FieldDetail');
  const tw = useTranslations('FieldWizard');
  const locale = useLocale();
  const router = useRouter();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const lang = locale === 'en' ? 'en' : 'ja';
  const label = localizedLabel(field, locale);
  const objectLabel = localizedLabel(object, locale);
  const deletable = field.isCustom && !field.isNameField;

  const rows = detailRows(field, object, objects, locale, t, tw);

  return (
    <>
      <div>
        <Link
          href={fieldsTabPath(object.apiName)}
          className="text-[13px] text-primary hover:underline"
        >
          ← {tw('back', { object: objectLabel })}
        </Link>
      </div>

      <StatusMessage status={initialStatus} />

      <section className={`${cardClass} flex flex-col gap-3 px-5 py-4`}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-[1_1_260px]">
            <div className="text-xs text-muted-foreground">
              {field.isCustom ? t('pageLabel') : t('standardPageLabel')}
            </div>
            <h1 className="m-0 text-xl font-bold">{label}</h1>
          </div>
          <Link href={fieldPath(object.apiName, field.apiName, '/edit')} className={buttonClass}>
            {t('edit')}
          </Link>
          {deletable && (
            <button
              type="button"
              className={`${buttonClass} text-destructive`}
              onClick={() => setDeleteOpen(true)}
            >
              {t('delete')}
            </button>
          )}
        </div>
        {!field.isCustom && (
          <p className="m-0 text-[13px] text-muted-foreground">{t('standardNote')}</p>
        )}
        {field.type === 'roll_up_summary' && (
          <RollUpRecalcPanel objectApiName={object.apiName} field={field} />
        )}

        <dl
          className="m-0 grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-x-8 gap-y-2.5 text-[13px]"
          data-testid="field-details"
        >
          {rows.map((row) => (
            <div
              key={row.key}
              className="border-b border-[#EEE] pb-1.5"
              data-testid={`field-detail-${row.key}`}
            >
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="m-0 whitespace-pre-line text-sm [overflow-wrap:anywhere]">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>

        <h2 className="mt-2 mb-0 text-base font-bold">{t('flsTitle')}</h2>
        <div className="overflow-x-auto">
          <table className={`${tableClass} max-w-[560px]`} data-testid="field-fls">
            <thead>
              <tr>
                <th scope="col" className="w-1/2">
                  {tw('profile')}
                </th>
                <th scope="col">{tw('visible')}</th>
                <th scope="col">{tw('readOnly')}</th>
              </tr>
            </thead>
            <tbody>
              {field.fieldPermissions.map((p) => (
                <tr key={p.profileId} data-testid={`field-fls-${p.profileApiName}`}>
                  <th scope="row" className="font-semibold">
                    {lang === 'en' ? p.profileLabelEn : p.profileLabelJa}
                  </th>
                  <td>{p.visible ? t('yes') : t('no')}</td>
                  <td>{p.readOnly ? t('yes') : t('no')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {deletable && (
        <DeleteFieldDialog
          objectApiName={object.apiName}
          field={field}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          onDeleted={() => {
            setDeleteOpen(false);
            router.push(
              `${SETUP_OBJECTS_PATH}/${encodeURIComponent(object.apiName)}?${new URLSearchParams({ tab: 'fields', fieldDeleted: label })}`,
            );
            router.refresh();
          }}
        />
      )}
    </>
  );
}

type T = ReturnType<typeof useTranslations>;

/** The rows of the detail list: common settings, then the type's own. */
function detailRows(
  field: FieldDetail,
  object: ObjectDetail,
  objects: ObjectSummary[],
  locale: string,
  t: T,
  tw: T,
): Row[] {
  const lang = locale === 'en' ? 'en' : 'ja';
  const def = FIELD_TYPES[field.type];
  const options: readonly string[] = def.options;
  const c = field.config;
  const yesNo = (v: unknown) => (v === true ? t('yes') : t('no'));
  const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : t('none'));
  const objectName = (id: unknown) => {
    const o = objects.find((x) => x.id === id);
    return o ? `${localizedLabel(o, locale)} (${o.apiName})` : t('none');
  };

  const rows: Row[] = [
    { key: 'labelJa', label: tw('labelJa'), value: field.labelJa },
    { key: 'labelEn', label: tw('labelEn'), value: field.labelEn },
    { key: 'apiName', label: tw('apiName'), value: field.apiName },
    { key: 'type', label: t('dataType'), value: def.label[lang] },
    { key: 'kind', label: t('kind'), value: field.isCustom ? t('custom') : t('standard') },
    { key: 'description', label: tw('description'), value: text(field.description) },
    { key: 'helpText', label: tw('helpText'), value: text(field.helpText) },
  ];
  const add = (key: string, label: string, value: string) => rows.push({ key, label, value });

  if (options.includes('required') || def.alwaysRequired)
    add('required', t('required'), yesNo(field.required));
  if (options.includes('length') && field.length !== null)
    add('length', tw('length'), String(field.length));
  if (
    (options.includes('decimal_places') && field.type !== 'formula') ||
    (field.type === 'formula' && formulaHasDecimals(String(c.return_type)))
  ) {
    const places = field.decimalPlaces ?? c.decimal_places;
    add(
      'decimalPlaces',
      tw('decimalPlaces'),
      typeof places === 'number' ? String(places) : t('none'),
    );
  }
  if (options.includes('visible_lines') && field.visibleLines !== null) {
    add('visibleLines', tw('visibleLines'), String(field.visibleLines));
  }
  if (options.includes('default_value'))
    add('defaultValue', tw('defaultValue'), text(field.defaultValue));
  if (options.includes('unique')) add('unique', tw('unique'), yesNo(field.unique));
  if (options.includes('case_sensitive'))
    add('caseSensitive', tw('caseSensitive'), yesNo(field.caseSensitive));
  if (options.includes('external_id')) add('externalId', tw('externalId'), yesNo(field.externalId));

  switch (field.type) {
    case 'checkbox':
      add(
        'defaultChecked',
        tw('defaultValue'),
        c.default_checked ? tw('checked') : tw('unchecked'),
      );
      break;
    case 'picklist':
    case 'multi_picklist':
      add(
        'picklistValues',
        tw('picklistValues'),
        field.picklistValues
          .map(
            (v) =>
              `${v.apiName}${v.isDefault ? ` ${t('defaultMark')}` : ''}${v.isActive ? '' : ` ${t('inactiveMark')}`}`,
          )
          .join('\n') || t('none'),
      );
      add('restricted', tw('restricted'), yesNo(c.restricted));
      add('sortAlphabetically', tw('sortAlphabetically'), yesNo(c.sort_alphabetically));
      break;
    case 'auto_number':
      add('displayFormat', tw('displayFormat'), text(c.display_format));
      add('startingNumber', tw('startingNumber'), String(c.starting_number ?? ''));
      break;
    case 'formula':
      add('returnType', tw('returnType'), tw(`returnTypes.${String(c.return_type)}`));
      add('formula', tw('formula'), text(c.formula));
      add(
        'blankHandling',
        tw('blankHandling'),
        c.blank_handling === 'blank' ? tw('blankBlank') : tw('blankZero'),
      );
      break;
    case 'lookup':
    case 'master_detail':
      if (field.systemColumn) {
        add('relatedTo', tw('relatedTo'), localizedLabel(USER_OBJECT, locale));
        break;
      }
      add('relatedTo', tw('relatedTo'), objectName(c.related_object_id));
      add('relatedListLabelJa', tw('relatedListLabelJa'), text(c.related_list_label_ja));
      add('relatedListLabelEn', tw('relatedListLabelEn'), text(c.related_list_label_en));
      if (field.type === 'lookup') {
        add(
          'onDelete',
          tw('onDelete'),
          c.on_delete === 'restrict' ? tw('onDeleteRestrict') : tw('onDeleteClear'),
        );
      } else {
        add(
          'sharing',
          tw('sharing'),
          c.sharing === 'read_only' ? tw('sharingReadOnly') : tw('sharingReadWrite'),
        );
        add('allowReparenting', tw('allowReparenting'), yesNo(c.allow_reparenting));
      }
      break;
    case 'roll_up_summary':
      {
        // "Object — Master-detail field" (the relationship the roll-up uses).
        const relationship = rollUpRelationships(object).find(
          (r) => r.fieldId === c.relationship_field_id,
        );
        add(
          'summarizedObject',
          tw('summarizedObject'),
          relationship
            ? rollUpRelationshipLabel(relationship, locale)
            : objectName(c.summarized_object_id),
        );
      }
      add('rollUpType', tw('rollUpType'), tw(`functions.${String(c.function)}`));
      if (c.function !== 'COUNT')
        add('fieldToAggregate', tw('fieldToAggregate'), text(c.field_to_aggregate));
      break;
    case 'encrypted_text':
      add(
        'maskType',
        tw('maskType'),
        c.mask_type === 'last_four'
          ? tw('maskLastFour')
          : c.mask_type === 'credit_card'
            ? tw('maskCreditCard')
            : tw('maskAll'),
      );
      add('maskChar', tw('maskChar'), text(c.mask_char));
      break;
    case 'geolocation':
      add(
        'notation',
        tw('notation'),
        c.notation === 'dms' ? tw('notationDms') : tw('notationDecimal'),
      );
      break;
    default:
      break;
  }
  if (canTrackHistory(field.type, field.systemColumn))
    add('trackHistory', tw('trackHistory'), yesNo(field.trackHistory));
  add('inLayout', t('inLayout'), yesNo(field.inLayout));
  return rows;
}
