'use client';

import {
  COUNT_MEASURE,
  type RecordFieldValue,
  type ReportColumn,
  type ReportGroup,
  type ReportResult,
  type ReportRow,
  type ReportTotals,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { Fragment, useState } from 'react';
import { cardClass, tableClass } from '@/components/setup/styles';
import { Link } from '@/i18n/navigation';
import { localizedLabel } from '@/lib/labels';
import { recordPath } from '@/lib/record-list';
import { cn } from '@/lib/utils';

/** Recharts is only downloaded when a report with a chart is shown. */
const ReportChart = dynamic(() => import('./report-chart'), {
  ssr: false,
  loading: () => <div className="h-[330px] animate-pulse rounded-md bg-muted" />,
});

/** "!": the table style aligns every header to the left. */
const NUMBER = 'text-right! tabular-nums';

/** Names of the measures: 「件数」, 「金額の合計」. */
export function useSummaryLabel(
  result: Pick<ReportResult, 'summaries' | 'parent' | 'object'>,
): (key: string) => string {
  const t = useTranslations('Reports');
  const locale = useLocale();
  return (key) => {
    const s = result.summaries.find((x) => x.key === key);
    if (s) {
      return t('summaryLabel', { field: localizedLabel(s, locale), fn: t(`functions.${s.fn}`) });
    }
    return result.parent
      ? t('countOf', { object: localizedLabel(result.object, locale) })
      : t('count');
  };
}

/** A finished report: chart, totals by group, and the detail rows. */
export function ReportResultView({ result }: { result: ReportResult }) {
  const t = useTranslations('Reports');
  const locale = useLocale();
  const [showDetails, setShowDetails] = useState(true);
  const { chart, groupings } = result;
  const grouped = groupings.length > 0;

  const summaryLabel = useSummaryLabel(result);

  return (
    <div className="flex flex-col gap-4" data-testid="report-result">
      {chart && grouped && (
        <section className={`${cardClass} p-4`}>
          <ReportChart
            result={result}
            chart={chart}
            measureLabel={summaryLabel(chart.measure)}
            groupLabel={localizedLabel(groupings[0]!, locale)}
          />
        </section>
      )}
      <TotalsTable result={result} summaryLabel={summaryLabel} />
      {grouped && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={showDetails}
            onChange={(e) => setShowDetails(e.target.checked)}
          />
          {t('showDetails')}
        </label>
      )}
      {(!grouped || showDetails) && <DetailTable result={result} />}
    </div>
  );
}

export function TotalsTable({
  result,
  summaryLabel,
  plain = false,
}: {
  result: ReportResult;
  summaryLabel: (key: string) => string;
  /** Without a card of its own (inside a dashboard component). */
  plain?: boolean;
}) {
  const t = useTranslations('Reports');
  const locale = useLocale();
  const { groupings, groups, summaries, parent, totals } = result;
  const values = (total: ReportTotals) => (
    <>
      {total.parentCount !== null && (
        <td className={NUMBER}>{total.parentCount.toLocaleString('en-US')}</td>
      )}
      <td className={NUMBER}>{total.count.toLocaleString('en-US')}</td>
      {summaries.map((s) => (
        <td key={s.key} className={NUMBER}>
          {total.summaries[s.key]?.display ?? '—'}
        </td>
      ))}
    </>
  );
  const row = (group: ReportGroup, level: number) => (
    <tr
      key={`${level}|${group.value ?? ''}`}
      data-testid="report-group"
      className={cn(level === 0 && groupings.length > 1 && 'bg-[#FAFAF9] font-semibold')}
    >
      {groupings.map((g, i) =>
        i === level ? (
          <th key={g.key} scope="row" className="font-medium">
            {group.label ?? t('blank')}
          </th>
        ) : (
          <td key={g.key} />
        ),
      )}
      {values(group)}
    </tr>
  );

  return (
    <section className={plain ? undefined : `${cardClass} overflow-x-auto`}>
      <table className={tableClass} data-testid="report-totals">
        <caption className="sr-only">{t('groupTotals')}</caption>
        <thead>
          <tr>
            {groupings.map((g) => (
              <th key={g.key} scope="col">
                {localizedLabel(g, locale)}
              </th>
            ))}
            {groupings.length === 0 && <th scope="col">{t('grandTotal')}</th>}
            {parent && (
              <th scope="col" className={NUMBER}>
                {t('countOf', { object: localizedLabel(parent, locale) })}
              </th>
            )}
            <th scope="col" className={NUMBER}>
              {summaryLabel(COUNT_MEASURE)}
            </th>
            {summaries.map((s) => (
              <th key={s.key} scope="col" className={NUMBER}>
                {summaryLabel(s.key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <Fragment key={g.value ?? ''}>
              {row(g, 0)}
              {g.groups.map((sub) => row(sub, 1))}
            </Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-bold" data-testid="report-grand-total">
            <th scope="row" colSpan={Math.max(1, groupings.length)}>
              {t('grandTotal')}
            </th>
            {values(totals)}
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

function DetailTable({ result }: { result: ReportResult }) {
  const t = useTranslations('Reports');
  const locale = useLocale();
  const { columns, groupings, rows, rowCount, truncated } = result;
  if (rowCount === 0) {
    return <p className={`${cardClass} m-0 px-5 py-6 text-sm`}>{t('noRows')}</p>;
  }
  const labels = groupLabels(result.groups);
  return (
    <section className={cardClass}>
      <div className="flex flex-wrap items-baseline gap-x-3 px-4 py-3">
        <h2 className="m-0 text-base font-bold">{t('details')}</h2>
        {truncated ? (
          <p
            role="status"
            data-testid="report-truncated"
            className="m-0 text-[13px] text-[#92400E]"
          >
            <strong>{t('truncated', { shown: rows.length })}</strong>{' '}
            {t('truncatedHint', { total: rowCount })}
          </p>
        ) : (
          <span className="text-[13px] text-muted-foreground">
            {t('rowCount', { count: rowCount })}
          </span>
        )}
      </div>
      <div className="max-h-[70vh] overflow-auto">
        <table className={tableClass} data-testid="report-details">
          <thead className="sticky top-0">
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cn(c.numeric && NUMBER)}>
                  {localizedLabel(c, locale)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const starts = !sameGroup(rows[i - 1], row);
              return (
                <Fragment key={`${row.parentId ?? ''}|${row.id ?? ''}`}>
                  {groupings.length > 0 && starts && (
                    <tr className="bg-[#E8F0FA]">
                      <th scope="rowgroup" colSpan={columns.length} className="font-semibold">
                        {row.group
                          .map((v, level) => (v !== null && labels[level]?.get(v)) || t('blank'))
                          .join(' / ')}
                      </th>
                    </tr>
                  )}
                  <tr data-testid="report-row">
                    {columns.map((c) => (
                      <td key={c.key} className={cn(c.numeric ? NUMBER : 'min-w-32')}>
                        <ReportCell result={result} row={row} column={c} value={row.cells[c.key]} />
                      </td>
                    ))}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const sameGroup = (a: ReportRow | undefined, b: ReportRow) =>
  a !== undefined && a.group.every((v, i) => v === b.group[i]);

function groupLabels(groups: readonly ReportGroup[]): Map<string, string | null>[] {
  const own = new Map(groups.map((g) => [g.value ?? '', g.label]));
  const nested = groups.flatMap((g) => g.groups);
  return nested.length > 0 ? [own, ...groupLabels(nested)] : [own];
}

/** Record names link to their record. */
export function ReportCell({
  result,
  row,
  column,
  value,
}: {
  result: ReportResult;
  row: ReportRow;
  column: ReportColumn;
  value: RecordFieldValue | undefined;
}) {
  const text = value?.display ?? null;
  if (text === null) return null;
  const target =
    column.key === 'Name'
      ? { object: result.object, id: row.id }
      : column.key === 'parent.Name'
        ? { object: result.parent, id: row.parentId }
        : null;
  if (!target?.object || !target.id) return text;
  return (
    <Link
      href={recordPath(target.object.apiName, target.id)}
      prefetch={false}
      className="text-primary hover:underline"
    >
      {text}
    </Link>
  );
}
