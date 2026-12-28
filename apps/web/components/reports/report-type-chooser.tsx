'use client';

import type { ReportType } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  buttonClass,
  cardClass,
  inputClass,
  labelClass,
  primaryButtonClass,
} from '@/components/setup/styles';
import { Link, useRouter } from '@/i18n/navigation';
import { localizedLabel } from '@/lib/labels';
import { newReportHref, REPORTS_PATH, reportTypeLabel, targetChoices } from '@/lib/report';

/** First step of a new report: its objects. */
export function ReportTypeChooser({ types }: { types: ReportType[] }) {
  const t = useTranslations('Reports');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const router = useRouter();
  const id = useId();
  const choices = targetChoices(types);
  const [index, setIndex] = useState(0);
  const labelOf = ({ type, join }: (typeof choices)[number]) => {
    const label = reportTypeLabel({ ...type, join }, locale, t);
    // Two relationships between the same objects: say which field.
    const twins = types.filter(
      (x) => x.parent?.apiName === type.parent?.apiName && x.object.apiName === type.object.apiName,
    );
    return type.relationship && twins.length > 1
      ? t('typeVia', { type: label, field: localizedLabel(type.relationship, locale) })
      : label;
  };
  const options = (related: boolean) =>
    choices.map((c, i) =>
      (c.relationship !== null) === related ? (
        <option key={i} value={i}>
          {labelOf(c)}
        </option>
      ) : null,
    );

  return (
    <section className={`${cardClass} mx-auto mt-6 flex w-full max-w-xl flex-col gap-4 p-6`}>
      <div>
        <h1 className="m-0 text-xl font-bold">{t('chooseType')}</h1>
        <p className="mt-1 mb-0 text-[13px] text-muted-foreground">{t('chooseTypeHint')}</p>
      </div>
      {choices.length === 0 ? (
        <p className="m-0 text-sm">{t('noTypes')}</p>
      ) : (
        <div className={labelClass}>
          <label htmlFor={id}>{t('type')}</label>
          <select
            id={id}
            className={inputClass}
            value={index}
            onChange={(e) => setIndex(Number(e.target.value))}
          >
            <optgroup label={t('groupSingle')}>{options(false)}</optgroup>
            <optgroup label={t('groupRelated')}>{options(true)}</optgroup>
          </select>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Link href={REPORTS_PATH} className={buttonClass}>
          {tCommon('cancel')}
        </Link>
        <button
          type="button"
          className={primaryButtonClass}
          disabled={choices.length === 0}
          onClick={() => router.push(newReportHref(choices[index]!))}
        >
          {t('next')}
        </button>
      </div>
    </section>
  );
}
