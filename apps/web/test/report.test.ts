import type { RecordDescribeField, ReportGroup } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  axisTick,
  CHART_MAX_BARS,
  chartData,
  chartMeasures,
  definitionBody,
  newReportHref,
  nextSummary,
  reportFieldChoices,
  reportForm,
  targetChoices,
} from '../lib/report';

const field = (apiName: string, type: RecordDescribeField['type'], more = {}) =>
  ({
    apiName,
    type,
    labelJa: apiName,
    labelEn: apiName,
    isNameField: apiName === 'Name',
    sortable: true,
    relatedObject: null,
    picklistValues: [],
    config: {},
    ...more,
  }) as unknown as RecordDescribeField;
const child = {
  labelJa: '商談',
  labelEn: 'Opportunity',
  listColumns: ['Name', 'Amount'],
  fields: [
    field('Name', 'text'),
    field('Amount', 'currency'),
    field('CloseDate', 'date'),
    field('Calc__c', 'formula'),
    field('Hidden__c', 'lookup', { relatedObject: { readable: false } }),
  ],
};
const parent = {
  labelJa: '取引先',
  labelEn: 'Account',
  listColumns: ['Name'],
  fields: [field('Name', 'text'), field('NumberOfEmployees', 'number')],
};
const names = (fields: readonly RecordDescribeField[]) => fields.map((f) => f.apiName);
const target = { objectApiName: 'Opportunity', relationship: 'Account', join: 'left' as const };

describe('field choices', () => {
  it('names the object of a field when there are two, and offers the number of children', () => {
    const choices = reportFieldChoices(child, parent);
    expect(choices.filter[0]).toMatchObject({
      apiName: '@childCount',
      labelJa: '商談の件数',
      type: 'number',
    });
    expect(names(choices.column)).toContain('parent.Name');
    expect(choices.column[0]!.labelJa).toBe('取引先: Name');
    // Numbers of the parent would be added once per child; formulas are not stored.
    expect(names(choices.summary)).toEqual(['Amount']);
    expect(names(choices.group)).toEqual(['parent.Name', 'Name', 'CloseDate']);
    expect(names(reportFieldChoices(child, null).filter)).toEqual(['Name', 'Amount', 'CloseDate']);
  });
});

describe('form and body', () => {
  const choices = reportFieldChoices(child, parent);
  const form = reportForm(null, child, parent);

  it('a new report is a table of the default columns', () => {
    expect(definitionBody(form, target, choices)).toMatchObject({
      ...target,
      format: 'tabular',
      columns: ['parent.Name', 'Name', 'Amount'],
      groupings: [],
      chart: null,
    });
  });

  it('summary: units only for dates; a chart value that is gone becomes the count', () => {
    const edited = {
      ...form,
      format: 'summary' as const,
      groupings: [
        { field: 'CloseDate', dateUnit: 'fiscal_year' as const },
        { field: 'Name', dateUnit: 'month' as const },
      ],
      chartType: 'bar' as const,
      measure: 'sum:Amount',
    };
    expect(definitionBody(edited, target, choices)).toMatchObject({
      groupings: [
        { field: 'CloseDate', dateUnit: 'fiscal_year' },
        { field: 'Name', dateUnit: null },
      ],
      chart: { type: 'bar', measure: 'count' },
    });
    // Changed back to a table: groups and chart are not sent.
    expect(definitionBody({ ...edited, format: 'tabular' }, target, choices)).toMatchObject({
      groupings: [],
      chart: null,
    });
  });

  it('summaries: the next free one; a donut only shows shares', () => {
    const summaries = [{ field: 'Amount', fn: 'sum' as const }];
    expect(nextSummary({ summaries: [] }, choices.summary)).toEqual(summaries[0]);
    expect(nextSummary({ summaries }, choices.summary)).toEqual({ field: 'Amount', fn: 'avg' });
    const both = [...summaries, { field: 'Amount', fn: 'avg' as const }];
    expect(chartMeasures({ summaries: both, chartType: 'donut' })).toEqual(['count', 'sum:Amount']);
    expect(chartMeasures({ summaries: both, chartType: 'bar' })).toHaveLength(3);
  });

  it('types: a relationship has two joins', () => {
    const object = { apiName: 'Opportunity', labelJa: '商談', labelEn: 'Opportunity' };
    const relationship = { apiName: 'Account', labelJa: '取引先', labelEn: 'Account' };
    const choicesOf = targetChoices([
      { object, relationship: null, parent: null },
      { object, relationship, parent: relationship },
    ]);
    expect(choicesOf.map(newReportHref)).toEqual([
      '/reports/new?object=Opportunity',
      '/reports/new?object=Opportunity&via=Account&join=inner',
      '/reports/new?object=Opportunity&via=Account&join=left',
    ]);
  });
});

describe('chartData', () => {
  const group = (value: string, count: number, sum: string | null = null): ReportGroup => ({
    value,
    label: value,
    count,
    parentCount: null,
    summaries: { 'min:Amount': { value: sum, display: sum } },
    groups: [],
  });
  const groups = Array.from({ length: 40 }, (_, i) => group(`g${i}`, i));
  const plain = [{ key: 'X', labelJa: '', labelEn: '', dateUnit: null }];

  it('bars: the largest groups, in the order of the report', () => {
    const { points, notes } = chartData(
      { groups, groupings: plain },
      { type: 'bar', measure: 'count' },
    );
    expect(points).toHaveLength(CHART_MAX_BARS);
    expect(points[0]!.key).toBe('g10');
    expect(notes).toEqual(['topOnly']);
  });

  it('a line over dates keeps every period', () => {
    const groupings = [{ ...plain[0]!, dateUnit: 'month' as const }];
    expect(
      chartData({ groups, groupings }, { type: 'line', measure: 'count' }).points,
    ).toHaveLength(40);
  });

  it('donut: seven slices and the rest; nothing for 0', () => {
    const { points, other, notes } = chartData(
      { groups: groups.slice(0, 10), groupings: plain },
      { type: 'donut', measure: 'count' },
    );
    expect(points.map((p) => p.value)).toEqual([9, 8, 7, 6, 5, 4, 3]);
    expect([other, notes]).toEqual([3, ['notPositive']]);
  });

  it('groups without a value are left out', () => {
    const some = [group('a', 1, '5'), group('b', 1, null)];
    const { points } = chartData(
      { groups: some, groupings: plain },
      { type: 'bar', measure: 'min:Amount' },
    );
    expect(points.map((p) => p.key)).toEqual(['a']);
  });

  it('axis ticks', () => {
    expect(axisTick(2000, 'ja')).toBe('2,000');
    expect(axisTick(12_000_000, 'ja')).toBe('1200万');
    expect(axisTick(12_000_000, 'en')).toBe('12M');
  });
});
