import { describe, expect, it } from 'vitest';
import {
  dateContext,
  fiscalQuarterOf,
  fiscalYearOf,
  fiscalYearRange,
  normalizeDateValue,
  RELATIVE_DATES,
  resolveDateRange,
} from './relative-dates';

const range = (value: string, today: string, fiscalYearStartMonth = 4) => {
  const r = resolveDateRange(value, { today, fiscalYearStartMonth });
  return r && `${r.from}..${r.to}`;
};

describe('resolveDateRange', () => {
  it('a day is a range of one day; other texts are no dates', () => {
    expect(range('2026-12-28', '2026-01-01')).toBe('2026-12-28..2026-12-28');
    for (const text of ['', 'soon', 'THIS_MONTH:3', 'LAST_N_DAYS', 'LAST_N_DAYS:0', '2026-02-30']) {
      expect(range(text, '2026-01-01'), text).toBeNull();
    }
    for (const token of RELATIVE_DATES) expect(range(token, '2026-01-01'), token).not.toBeNull();
  });

  it('days and months, over the ends of months and years', () => {
    expect(range('TODAY', '2026-03-01')).toBe('2026-03-01..2026-03-01');
    expect(range('YESTERDAY', '2028-03-01')).toBe('2028-02-29..2028-02-29');
    expect(range('TOMORROW', '2026-12-31')).toBe('2027-01-01..2027-01-01');
    expect(range('THIS_MONTH', '2028-02-10')).toBe('2028-02-01..2028-02-29');
    expect(range('LAST_MONTH', '2026-01-31')).toBe('2025-12-01..2025-12-31');
    expect(range('NEXT_MONTH', '2026-12-31')).toBe('2027-01-01..2027-01-31');
    expect(range('LAST_N_DAYS:7', '2026-03-03')).toBe('2026-02-25..2026-03-03');
    expect(range('NEXT_N_DAYS:1', '2026-03-03')).toBe('2026-03-03..2026-03-03');
  });

  it('weeks start on Monday', () => {
    // 2026-12-28 is a Monday, 2027-01-03 the Sunday of the same week.
    for (const today of ['2026-12-28', '2026-12-31', '2027-01-03']) {
      expect(range('THIS_WEEK', today)).toBe('2026-12-28..2027-01-03');
      expect(range('LAST_WEEK', today)).toBe('2026-12-21..2026-12-27');
      expect(range('NEXT_WEEK', today)).toBe('2027-01-04..2027-01-10');
    }
    expect(range('THIS_WEEK', '2027-01-04')).toBe('2027-01-04..2027-01-10');
  });

  it('fiscal years and quarters from April', () => {
    expect(range('THIS_FISCAL_YEAR', '2026-03-31')).toBe('2025-04-01..2026-03-31');
    expect(range('THIS_FISCAL_YEAR', '2026-04-01')).toBe('2026-04-01..2027-03-31');
    expect(range('LAST_FISCAL_YEAR', '2026-04-01')).toBe('2025-04-01..2026-03-31');
    expect(range('NEXT_FISCAL_YEAR', '2027-01-15')).toBe('2027-04-01..2028-03-31');
    expect(range('THIS_QUARTER', '2027-02-01')).toBe('2027-01-01..2027-03-31');
    expect(range('LAST_QUARTER', '2026-04-01')).toBe('2026-01-01..2026-03-31');
    expect(range('NEXT_QUARTER', '2027-03-31')).toBe('2027-04-01..2027-06-30');
  });

  it('follows the start month of the tenant', () => {
    expect(range('THIS_FISCAL_YEAR', '2026-12-28', 1)).toBe('2026-01-01..2026-12-31');
    expect(range('THIS_FISCAL_YEAR', '2026-02-28', 3)).toBe('2025-03-01..2026-02-28');
    // From February: Feb–Apr, May–Jul, Aug–Oct, Nov–Jan.
    expect(range('THIS_QUARTER', '2027-01-31', 2)).toBe('2026-11-01..2027-01-31');
    expect(fiscalQuarterOf('2027-01-31', 2)).toBe(4);
    expect(fiscalYearRange(2026, 4)).toEqual({ from: '2026-04-01', to: '2027-03-31' });
  });

  it('today is the day in Tokyo, not in UTC', () => {
    // One second before and exactly at midnight of 1 April in Tokyo.
    const before = dateContext(4, new Date('2026-03-31T14:59:59Z'));
    const after = dateContext(4, new Date('2026-03-31T15:00:00Z'));
    expect(before.today).toBe('2026-03-31');
    expect(resolveDateRange('THIS_FISCAL_YEAR', before)?.from).toBe('2025-04-01');
    expect(after.today).toBe('2026-04-01');
    expect(resolveDateRange('THIS_FISCAL_YEAR', after)?.from).toBe('2026-04-01');

    const jst1am = dateContext(4, new Date('2026-03-31T16:00:00Z'));
    expect(jst1am.today).toBe('2026-04-01');
    expect(fiscalYearOf(jst1am.today, 4)).toBe(2026);
    expect(resolveDateRange('THIS_MONTH', jst1am)).toEqual({
      from: '2026-04-01',
      to: '2026-04-30',
    });
    // Sunday 23:00 UTC is already Monday in Tokyo.
    const monday = dateContext(4, new Date('2026-12-27T23:00:00Z'));
    expect(resolveDateRange('THIS_WEEK', monday)?.from).toBe('2026-12-28');
  });
});

it('normalizeDateValue keeps the token, not the days', () => {
  expect(normalizeDateValue(' this_fiscal_year ')).toBe('THIS_FISCAL_YEAR');
  expect(normalizeDateValue('NEXT_N_DAYS:07')).toBe('NEXT_N_DAYS:7');
  expect(normalizeDateValue('2026-04-01')).toBe('2026-04-01');
  expect(normalizeDateValue('LAST_N_DAYS:9999')).toBeNull();
});
