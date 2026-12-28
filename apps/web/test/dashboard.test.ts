import {
  type Dashboard,
  type ReportGroup,
  type ReportSummary,
  saveDashboardSchema,
} from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  componentErrors,
  dashboardBody,
  dashboardForm,
  groupValue,
  kpiText,
  lastUpdated,
  measureOf,
  measureParts,
  reportChoices,
  runLimited,
} from '../lib/dashboard';

const REPORT = '0190a000-0000-7000-8000-000000000001';
const component = (n: number, x: number, y: number) => ({
  id: `0190a000-0000-7000-8000-00000000010${n}`,
  type: 'kpi' as const,
  title: `C${n}`,
  titleEn: null,
  measure: 'count',
  status: 'ok' as const,
  report: { id: REPORT, name: 'R', nameEn: null },
  x,
  y,
  w: 3,
  h: 2,
});
const dashboard: Dashboard = {
  id: '0190a000-0000-7000-8000-000000000002',
  name: 'D',
  nameEn: null,
  description: null,
  folder: 'private',
  ownerName: null,
  updatedAt: '2026-01-01T00:00:00.000Z',
  editable: true,
  isDefault: false,
  components: [component(1, 3, 0), component(2, 0, 0), component(3, 0, 2)],
};

describe('form', () => {
  it('sends the components in reading order, as the API accepts them', () => {
    const body = dashboardBody(dashboardForm(dashboard));
    expect(body.components.map((c) => c.title)).toEqual(['C2', 'C1', 'C3']);
    expect(saveDashboardSchema.safeParse(body).success).toBe(true);
  });

  it('errors go to the component in that order', () => {
    const form = dashboardForm(dashboard);
    const errors = componentErrors(form, { 'components.0.reportId': 'x', name: 'y' });
    expect(errors).toEqual({ [component(2, 0, 0).id]: 'x' });
  });
});

describe('values', () => {
  const totals = {
    count: 1234,
    parentCount: null,
    summaries: {
      'sum:Amount': { value: null, display: null },
      'avg:Amount': { value: null, display: null },
      'max:Amount': { value: '5', display: '¥5' },
    },
  };

  it('KPI: a sum of nothing is 0, an average of nothing is no value', () => {
    expect(kpiText({ totals }, 'count')).toBe('1,234');
    expect(kpiText({ totals }, 'sum:Amount')).toBe('0');
    expect(kpiText({ totals }, 'avg:Amount')).toBeNull();
    expect(kpiText({ totals }, 'max:Amount')).toBe('¥5');
    const group: ReportGroup = { ...totals, value: null, label: null, groups: [] };
    expect(groupValue(group, 'sum:Amount')).toBeNull();
  });

  it('the oldest result gives the time', () => {
    expect(lastUpdated([])).toBeNull();
    expect(
      lastUpdated([{ ranAt: '2026-01-01T00:05:00.000Z' }, { ranAt: '2026-01-01T00:01:00.000Z' }]),
    ).toBe('2026-01-01T00:01:00.000Z');
  });
});

describe('settings', () => {
  it('measures: a donut only counts and sums', () => {
    expect(measureParts('count')).toEqual({ fn: 'sum', field: '' });
    expect(measureParts('avg:Amount')).toEqual({ fn: 'avg', field: 'Amount' });
    expect(measureOf('bar', 'avg', 'Amount')).toBe('avg:Amount');
    expect(measureOf('donut', 'avg', 'Amount')).toBe('sum:Amount');
    expect(measureOf('donut', 'avg', '')).toBe('count');
  });

  it('reports: grouped for charts, public for public dashboards', () => {
    const report = (name: string, format: string, folder: string) =>
      ({ name, format, folder }) as ReportSummary;
    const reports = [
      report('1', 'summary', 'public'),
      report('2', 'tabular', 'public'),
      report('3', 'summary', 'private'),
    ];
    const names = (...args: [Parameters<typeof reportChoices>[1], 'private' | 'public']) =>
      reportChoices(reports, ...args).map((r) => r.name);
    expect(names('kpi', 'private')).toEqual(['1', '2', '3']);
    expect(names('bar', 'private')).toEqual(['1', '3']);
    expect(names('table', 'public')).toEqual(['1', '2']);
  });
});

it('runLimited never runs more than the limit', async () => {
  let running = 0;
  let most = 0;
  const done: number[] = [];
  await runLimited([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 2));
    running--;
    done.push(n);
  });
  expect(most).toBe(3);
  expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
});
