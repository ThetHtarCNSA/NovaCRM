import { describe, expect, it } from 'vitest';
import {
  isReportSummaryField,
  parseReportFieldKey,
  periodLabel,
  reportDefinitionSchema,
  reportFieldKey,
} from './reports';

const base = { objectApiName: 'Opportunity', format: 'summary', columns: ['Name'] };
const problems = (body: Record<string, unknown>) => {
  const result = reportDefinitionSchema.safeParse({ ...base, ...body });
  return result.success ? [] : result.error.issues.map((i) => i.path.join('.'));
};

describe('reportDefinitionSchema', () => {
  const groupings = [{ field: 'StageName' }];
  const summaries = [
    { field: 'Amount', fn: 'sum' },
    { field: 'Amount', fn: 'avg' },
  ];

  it('accepts a summary report with a chart', () => {
    expect(
      problems({ groupings, summaries, chart: { type: 'donut', measure: 'sum:Amount' } }),
    ).toEqual([]);
    expect(problems({ groupings, chart: { type: 'line', measure: 'count' } })).toEqual([]);
  });

  it('refuses shapes that make no sense', () => {
    expect(problems({})).toEqual(['groupings']);
    expect(problems({ format: 'tabular', groupings })).toEqual(['groupings']);
    expect(problems({ groupings, join: 'left' })).toEqual(['join']);
    expect(problems({ groupings: [...groupings, { field: 'stagename' }] })).toEqual([
      'groupings.1.field',
    ]);
    expect(problems({ groupings, summaries: [summaries[0], summaries[0]] })).toEqual([
      'summaries.1.field',
    ]);
    // Not a summary of the report; an average has no shares.
    for (const measure of ['max:Amount', 'avg:Amount']) {
      expect(problems({ groupings, summaries, chart: { type: 'donut', measure } })).toEqual([
        'chart.measure',
      ]);
    }
  });
});

it('field keys', () => {
  expect(parseReportFieldKey(reportFieldKey('parent', 'Name'))).toEqual({
    source: 'parent',
    apiName: 'Name',
  });
  expect(parseReportFieldKey('Amount')).toEqual({ source: 'main', apiName: 'Amount' });
  expect(isReportSummaryField({ type: 'roll_up_summary', rollUpResultType: 'currency' })).toBe(
    true,
  );
  expect(isReportSummaryField({ type: 'formula' })).toBe(false);
});

it('periodLabel', () => {
  expect(periodLabel('2027-01-01', 'month', 4, 'ja')).toBe('2027年1月');
  expect(periodLabel('2027-01-01', 'quarter', 4, 'ja')).toBe('2026年度 第4四半期');
  expect(periodLabel('2027-01-01', 'quarter', 4, 'en')).toBe('FY2026 Q4');
  expect(periodLabel('2026-04-01', 'fiscal_year', 4, 'ja')).toBe('2026年度');
});
