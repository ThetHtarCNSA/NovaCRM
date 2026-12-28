'use client';

import { COUNT_MEASURE, type ReportResult } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { axisTick, CHART_MAX_BARS, chartData } from '@/lib/report';
import { cn } from '@/lib/utils';

/** Checked for color vision deficiencies in this order; the names and values are always next to them. */
const SLICE_COLORS = ['#0B5CAB', '#F47230', '#00B894', '#F2A600', '#EE7FAC', '#008A17', '#6A4CE2'];
const OTHER_COLOR = '#A8A8A8';
const SERIES = '#0B5CAB';
const GRID = '#E5E5E5';
const TICK = { fill: '#5C5C5C', fontSize: 12 };

type Props = {
  result: ReportResult;
  chart: NonNullable<ReportResult['chart']>;
  measureLabel: string;
  groupLabel: string;
  /** Dashboards: the height of the component, and a description of its own instead of the caption. */
  height?: number;
  label?: string;
};

type Datum = { name: string; value: number; display: string; fill: string };

/**
 * Chart of the first grouping (Recharts). Loaded only by report pages
 * (next/dynamic in report-result.tsx). The table below it has every value.
 */
export default function ReportChart({
  result,
  chart,
  measureLabel,
  groupLabel,
  height: fixedHeight,
  label: ownLabel,
}: Props) {
  const t = useTranslations('Reports');
  const locale = useLocale();
  const { points, other, notes } = chartData(result, chart);
  const data: Datum[] = points.map((p, i) => ({
    name: p.label ?? t('blank'),
    value: p.value,
    display: p.display,
    fill: chart.type === 'donut' ? SLICE_COLORS[i]! : SERIES,
  }));
  if (other > 0) {
    const display = axisTick(other, locale);
    data.push({ name: t('chartOther'), value: other, display, fill: OTHER_COLOR });
  }
  if (data.length === 0) {
    return <p className="m-0 text-[13px] text-muted-foreground">{t('chartEmpty')}</p>;
  }

  const decimals = chart.measure !== COUNT_MEASURE;
  const tick = (value: number) => axisTick(value, locale);
  const tooltip = (
    <Tooltip
      cursor={chart.type === 'line' ? { stroke: '#A8A8A8' } : { fill: '#F3F3F3' }}
      content={({ active, payload }) => {
        const point = payload?.[0]?.payload as Datum | undefined;
        if (!active || !point) return null;
        return (
          <div className="rounded-md border border-[#DDDBDA] bg-white px-3 py-2 text-[13px] shadow-md">
            <div className="text-muted-foreground">{point.name}</div>
            <div className="font-semibold">
              {measureLabel}: {point.display}
            </div>
          </div>
        );
      }}
    />
  );
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const horizontal = chart.type === 'horizontal_bar';
  const compact = fixedHeight !== undefined;
  const height = compact
    ? // Bars that do not fit are reached by scrolling.
      Math.max(fixedHeight, horizontal ? data.length * 24 + 40 : 0)
    : horizontal
      ? Math.max(200, data.length * 34 + 40)
      : 300;
  const label = ownLabel ?? t('chartLabel', { measure: measureLabel, group: groupLabel });
  const margin = { top: 8, right: 24, bottom: 4, left: 8 };

  return (
    <figure className="m-0 flex flex-col gap-2" data-testid="report-chart" data-chart={chart.type}>
      {!compact && <figcaption className="text-sm font-semibold">{label}</figcaption>}
      <div
        role="img"
        aria-label={label}
        className={cn('flex flex-wrap items-center', compact ? 'gap-3' : 'gap-6')}
      >
        <div
          className={cn('min-w-0', compact ? 'flex-[1_1_160px]' : 'flex-[1_1_320px]')}
          style={{ height }}
        >
          <ResponsiveContainer width="100%" height="100%">
            {chart.type === 'donut' ? (
              <PieChart>
                <Pie
                  data={data}
                  dataKey="value"
                  nameKey="name"
                  innerRadius="58%"
                  outerRadius="92%"
                  stroke="#FFFFFF"
                  strokeWidth={2}
                  startAngle={90}
                  endAngle={-270}
                  isAnimationActive={false}
                />
                {tooltip}
              </PieChart>
            ) : chart.type === 'line' ? (
              <LineChart data={data} margin={margin}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="name" tick={TICK} tickLine={false} axisLine={{ stroke: GRID }} />
                <YAxis
                  tick={TICK}
                  tickLine={false}
                  axisLine={false}
                  width={64}
                  tickFormatter={tick}
                  allowDecimals={decimals}
                />
                {tooltip}
                <Line
                  dataKey="value"
                  type="linear"
                  stroke={SERIES}
                  strokeWidth={2}
                  dot={data.length <= CHART_MAX_BARS && { r: 4, fill: SERIES, stroke: '#FFFFFF' }}
                  activeDot={{ r: 5 }}
                  isAnimationActive={false}
                />
              </LineChart>
            ) : (
              <BarChart data={data} margin={margin} layout={horizontal ? 'vertical' : 'horizontal'}>
                <CartesianGrid stroke={GRID} vertical={horizontal} horizontal={!horizontal} />
                {horizontal ? (
                  <XAxis
                    type="number"
                    tick={TICK}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={tick}
                    allowDecimals={decimals}
                  />
                ) : (
                  <XAxis dataKey="name" tick={TICK} tickLine={false} axisLine={{ stroke: GRID }} />
                )}
                {horizontal ? (
                  <YAxis
                    type="category"
                    dataKey="name"
                    tick={TICK}
                    tickLine={false}
                    axisLine={{ stroke: GRID }}
                    width={140}
                    interval={0}
                  />
                ) : (
                  <YAxis
                    tick={TICK}
                    tickLine={false}
                    axisLine={false}
                    width={64}
                    tickFormatter={tick}
                    allowDecimals={decimals}
                  />
                )}
                {tooltip}
                <Bar
                  dataKey="value"
                  maxBarSize={24}
                  radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
        {chart.type === 'donut' && (
          <ul className="m-0 flex flex-[1_1_220px] list-none flex-col gap-1.5 p-0 text-[13px]">
            {data.map((d) => (
              <li key={`${d.name}|${d.fill}`} className="flex items-center gap-2">
                <span className="size-3 shrink-0 rounded-sm" style={{ background: d.fill }} />
                <span className="min-w-0 flex-1 break-words">{d.name}</span>
                <span className="tabular-nums">{d.display}</span>
                <span className="w-14 text-right text-muted-foreground tabular-nums">
                  {t('share', { percent: ((d.value / total) * 100).toFixed(1) })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {notes.map((note) => (
        <p key={note} className="m-0 text-xs text-muted-foreground">
          {note === 'topOnly'
            ? t('chartTopOnly', { count: CHART_MAX_BARS })
            : t('chartNotPositive')}
        </p>
      ))}
    </figure>
  );
}
