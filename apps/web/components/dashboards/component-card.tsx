'use client';

import {
  COUNT_MEASURE,
  type DashboardComponent,
  isDashboardChart,
  type ReportResult,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useId, useState } from 'react';
import { ReportCell, TotalsTable, useSummaryLabel } from '@/components/reports/report-result';
import { cardClass, smallButtonClass, tableClass } from '@/components/setup/styles';
import { Link } from '@/i18n/navigation';
import { componentTitle, groupValue, kpiText } from '@/lib/dashboard';
import { boxHeight } from '@/lib/dashboard-grid';
import { localizedLabel } from '@/lib/labels';
import { reportPath } from '@/lib/report';
import { cn } from '@/lib/utils';
import type { ComponentState } from './use-dashboard-results';

/** Recharts is only downloaded when a chart is shown. */
const ReportChart = dynamic(() => import('@/components/reports/report-chart'), {
  ssr: false,
  loading: () => <div className="h-full animate-pulse rounded-md bg-muted" />,
});

const NUMBER = 'text-right! tabular-nums';
/** Title row and padding of a card, in px. */
const CARD_CHROME = 72;

type Props = {
  component: DashboardComponent;
  state: ComponentState | undefined;
};

/** One component of a dashboard: its title, and the number, chart or table. */
export function ComponentCard({ component, state }: Props) {
  const t = useTranslations('Dashboards');
  const locale = useLocale();
  const id = useId();
  const [asTable, setAsTable] = useState(false);
  const title = componentTitle(component, locale);
  const chart = isDashboardChart(component.type);
  const data = state?.data ?? null;
  const problem =
    component.status === 'ok'
      ? (state?.error ?? null)
      : t(component.status === 'needs_fix' ? 'needsFix' : 'noAccess');

  return (
    <section
      aria-labelledby={`${id}-title`}
      aria-busy={component.status === 'ok' && !state}
      data-testid="dashboard-component"
      data-type={component.type}
      style={{ height: boxHeight(component.h) }}
      className={cn(cardClass, 'flex min-w-0 flex-col gap-1.5 overflow-hidden px-4 py-3')}
    >
      <div className="flex min-h-7 items-center gap-2">
        <h3 id={`${id}-title`} className="m-0 min-w-0 flex-1 truncate text-sm font-semibold">
          {component.report ? (
            <Link
              href={reportPath(component.report.id)}
              prefetch={false}
              title={t('openReport', { title })}
              className="hover:text-primary hover:underline"
            >
              {title}
            </Link>
          ) : (
            title
          )}
        </h3>
        {chart && data && !problem && (
          <button
            type="button"
            className={smallButtonClass}
            aria-label={t(asTable ? 'showChartOf' : 'showDataOf', { title })}
            onClick={() => setAsTable((on) => !on)}
          >
            {t(asTable ? 'showChart' : 'showData')}
          </button>
        )}
      </div>
      {problem ? (
        <p role="status" className="m-0 overflow-auto text-[13px] text-[#92400E]">
          {problem}
        </p>
      ) : !data ? (
        <div className="flex-1 animate-pulse rounded-md bg-muted" aria-hidden="true" />
      ) : component.type === 'kpi' ? (
        <Kpi result={data.result} measure={component.measure} />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto" tabIndex={0} role="group" aria-label={title}>
          {component.type === 'table' ? (
            <ResultTable result={data.result} />
          ) : asTable ? (
            <ChartTable result={data.result} measure={component.measure} title={title} />
          ) : (
            <Chart
              component={component}
              result={data.result}
              title={title}
              height={boxHeight(component.h) - CARD_CHROME}
            />
          )}
        </div>
      )}
    </section>
  );
}

function Kpi({ result, measure }: { result: ReportResult; measure: string }) {
  const label = useSummaryLabel(result);
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center">
      <div data-testid="kpi-value" className="truncate text-[26px] leading-tight font-bold">
        {kpiText(result, measure) ?? '—'}
      </div>
      <div className="truncate text-xs text-muted-foreground">{label(measure)}</div>
    </div>
  );
}

function Chart({
  component,
  result,
  title,
  height,
}: {
  component: DashboardComponent;
  result: ReportResult;
  title: string;
  height: number;
}) {
  const t = useTranslations('Dashboards');
  const tReports = useTranslations('Reports');
  const locale = useLocale();
  const summaryLabel = useSummaryLabel(result);
  const { chart, groupings, groups } = result;
  if (!chart || !groupings[0]) return null;
  const measureLabel = summaryLabel(component.measure);
  const groupLabel = localizedLabel(groupings[0], locale);
  return (
    <ReportChart
      result={result}
      chart={chart}
      measureLabel={measureLabel}
      groupLabel={groupLabel}
      height={height}
      label={t('chartLabel', {
        title,
        type: tReports(`chartTypes.${chart.type}`),
        measure: tReports('chartLabel', { measure: measureLabel, group: groupLabel }),
        count: groups.length,
      })}
    />
  );
}

/** 「データを表示」: every group of the chart with its value. */
function ChartTable({
  result,
  measure,
  title,
}: {
  result: ReportResult;
  measure: string;
  title: string;
}) {
  const t = useTranslations('Reports');
  const locale = useLocale();
  const summaryLabel = useSummaryLabel(result);
  const columns = measure === COUNT_MEASURE ? [measure] : [COUNT_MEASURE, measure];
  return (
    <table className={tableClass} data-testid="chart-data">
      <caption className="sr-only">{title}</caption>
      <thead className="sticky top-0">
        <tr>
          <th scope="col">{result.groupings[0] && localizedLabel(result.groupings[0], locale)}</th>
          {columns.map((c) => (
            <th key={c} scope="col" className={NUMBER}>
              {summaryLabel(c)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {result.groups.map((g) => (
          <tr key={g.value ?? ''}>
            <th scope="row" className="font-normal">
              {g.label ?? t('blank')}
            </th>
            {columns.map((c) => (
              <td key={c} className={NUMBER}>
                {groupValue(g, c) ?? '—'}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A table component: the totals by group, or the first rows of a report without groups. */
function ResultTable({ result }: { result: ReportResult }) {
  const t = useTranslations('Reports');
  const locale = useLocale();
  const summaryLabel = useSummaryLabel(result);
  if (result.groupings.length > 0) {
    return <TotalsTable result={result} summaryLabel={summaryLabel} plain />;
  }
  if (result.rowCount === 0) return <p className="m-0 text-[13px]">{t('noRows')}</p>;
  return (
    <>
      <table className={tableClass}>
        <thead className="sticky top-0">
          <tr>
            {result.columns.map((c) => (
              <th key={c.key} scope="col" className={cn(c.numeric && NUMBER)}>
                {localizedLabel(c, locale)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row) => (
            <tr key={`${row.parentId ?? ''}|${row.id ?? ''}`}>
              {result.columns.map((c) => (
                <td key={c.key} className={cn(c.numeric ? NUMBER : 'min-w-24')}>
                  <ReportCell result={result} row={row} column={c} value={row.cells[c.key]} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {result.truncated && (
        <p className="m-0 px-3 py-2 text-xs text-muted-foreground">
          {t('truncated', { shown: result.rows.length })} ·{' '}
          {t('rowCount', { count: result.rowCount })}
        </p>
      )}
    </>
  );
}
