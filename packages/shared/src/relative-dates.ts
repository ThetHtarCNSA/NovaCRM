import { normalizeDate } from './records';
import { tenantToday } from './tenant-time';

/*
 * Relative dates of filters (milestone 6-F): "THIS_MONTH", "LAST_N_DAYS:30" …
 * stored as they are and resolved to calendar days when the filter runs.
 * All arithmetic is on "YYYY-MM-DD" texts, so no server or browser time zone
 * is involved: only `today` (tenantToday(), Asia/Tokyo) depends on a zone.
 * Weeks start on Monday. Quarters are the quarters of the fiscal year.
 */

export const RELATIVE_DATES = [
  'TODAY',
  'YESTERDAY',
  'TOMORROW',
  'THIS_WEEK',
  'LAST_WEEK',
  'NEXT_WEEK',
  'THIS_MONTH',
  'LAST_MONTH',
  'NEXT_MONTH',
  'THIS_QUARTER',
  'LAST_QUARTER',
  'NEXT_QUARTER',
  'THIS_FISCAL_YEAR',
  'LAST_FISCAL_YEAR',
  'NEXT_FISCAL_YEAR',
] as const;
export type RelativeDate = (typeof RELATIVE_DATES)[number];

/** With a number of days: "LAST_N_DAYS:30". Today is one of the days. */
export const RELATIVE_DAY_COUNTS = ['LAST_N_DAYS', 'NEXT_N_DAYS'] as const;
export type RelativeDayCount = (typeof RELATIVE_DAY_COUNTS)[number];
export const RELATIVE_DAYS_MAX = 3650;

/** Japanese companies: April. A tenant setting (1–12). */
export const DEFAULT_FISCAL_YEAR_START_MONTH = 4;

/** What a relative date depends on. */
export interface DateContext {
  /** Today in the tenant's time zone: tenantToday(). */
  today: string;
  fiscalYearStartMonth: number;
}

export const dateContext = (fiscalYearStartMonth: number, now?: Date): DateContext => ({
  today: tenantToday(now),
  fiscalYearStartMonth,
});

/** First and last calendar day (inclusive, "YYYY-MM-DD"). */
export interface DateRange {
  from: string;
  to: string;
}

export type ParsedRelativeDate = { kind: RelativeDate } | { kind: RelativeDayCount; days: number };

/** null when the text is not a relative date (any case). */
export function parseRelativeDate(text: string): ParsedRelativeDate | null {
  const [name = '', count, ...rest] = text.trim().toUpperCase().split(':');
  if (count === undefined) {
    const kind = RELATIVE_DATES.find((r) => r === name);
    return kind ? { kind } : null;
  }
  const kind = RELATIVE_DAY_COUNTS.find((r) => r === name);
  const days = /^\d{1,4}$/.test(count) ? Number(count) : 0;
  if (!kind || rest.length > 0 || days < 1 || days > RELATIVE_DAYS_MAX) return null;
  return { kind, days };
}

/** The stored form of a date value: a day or a relative date; null when it is neither. */
export function normalizeDateValue(text: string): string | null {
  const relative = parseRelativeDate(text);
  if (relative) return 'days' in relative ? `${relative.kind}:${relative.days}` : relative.kind;
  return normalizeDate(text);
}

const DAY_MS = 86_400_000;
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, days: number) => toIso(Date.parse(day) + days * DAY_MS);

/** `count` whole months from the month `offset` months after year / month (1–12). */
function months(year: number, month: number, offset: number, count: number): DateRange {
  const start = month - 1 + offset;
  return {
    from: toIso(Date.UTC(year, start, 1)),
    to: toIso(Date.UTC(year, start + count, 0)),
  };
}

const yearMonth = (day: string) => ({ y: Number(day.slice(0, 4)), m: Number(day.slice(5, 7)) });

/** Fiscal years are named after the year they start in: 2027-03-31 is in 2026年度. */
export function fiscalYearOf(day: string, startMonth: number): number {
  const { y, m } = yearMonth(day);
  return m >= startMonth ? y : y - 1;
}

export const fiscalYearRange = (year: number, startMonth: number): DateRange =>
  months(year, startMonth, 0, 12);

/** 1–4, counted from the start of the fiscal year. */
export function fiscalQuarterOf(day: string, startMonth: number): number {
  return Math.floor(((yearMonth(day).m - startMonth + 12) % 12) / 3) + 1;
}

/** The days a date value stands for; null when it is not a date value. */
export function resolveDateRange(value: string, context: DateContext): DateRange | null {
  const relative = parseRelativeDate(value);
  if (!relative) {
    const day = normalizeDate(value);
    return day === null ? null : { from: day, to: day };
  }
  const { today, fiscalYearStartMonth: start } = context;
  const { y, m } = yearMonth(today);
  const day = (offset: number) => ({ from: addDays(today, offset), to: addDays(today, offset) });
  const week = (offset: number) => {
    // getUTCDay(): Sunday = 0; Monday must be 0 here.
    const weekday = (new Date(Date.parse(today)).getUTCDay() + 6) % 7;
    const from = addDays(today, offset * 7 - weekday);
    return { from, to: addDays(from, 6) };
  };
  const quarter = (offset: number) =>
    months(fiscalYearOf(today, start), start, (fiscalQuarterOf(today, start) - 1 + offset) * 3, 3);
  const year = (offset: number) => fiscalYearRange(fiscalYearOf(today, start) + offset, start);
  switch (relative.kind) {
    case 'TODAY':
      return day(0);
    case 'YESTERDAY':
      return day(-1);
    case 'TOMORROW':
      return day(1);
    case 'THIS_WEEK':
      return week(0);
    case 'LAST_WEEK':
      return week(-1);
    case 'NEXT_WEEK':
      return week(1);
    case 'THIS_MONTH':
      return months(y, m, 0, 1);
    case 'LAST_MONTH':
      return months(y, m, -1, 1);
    case 'NEXT_MONTH':
      return months(y, m, 1, 1);
    case 'THIS_QUARTER':
      return quarter(0);
    case 'LAST_QUARTER':
      return quarter(-1);
    case 'NEXT_QUARTER':
      return quarter(1);
    case 'THIS_FISCAL_YEAR':
      return year(0);
    case 'LAST_FISCAL_YEAR':
      return year(-1);
    case 'NEXT_FISCAL_YEAR':
      return year(1);
    case 'LAST_N_DAYS':
      return { from: addDays(today, 1 - relative.days), to: today };
    case 'NEXT_N_DAYS':
      return { from: today, to: addDays(today, relative.days - 1) };
  }
}
