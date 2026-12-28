import { describe, expect, it } from 'vitest';
import { boxesOverlap, DASHBOARD_LIMITS, saveDashboardSchema } from './dashboards';

const reportId = '0190a000-0000-7000-8000-000000000001';
const component = (over: object = {}) => ({
  type: 'kpi',
  title: 'T',
  reportId,
  x: 0,
  y: 0,
  w: 3,
  h: 2,
  ...over,
});
const parse = (components: object[], over: object = {}) =>
  saveDashboardSchema.safeParse({ name: 'D', components, ...over });
const paths = (components: object[]) =>
  parse(components).error?.issues.map((i) => i.path.join('.')) ?? [];

describe('boxesOverlap', () => {
  it('touching boxes do not overlap', () => {
    const a = { x: 0, y: 0, w: 3, h: 2 };
    expect(boxesOverlap(a, { x: 3, y: 0, w: 3, h: 2 })).toBe(false);
    expect(boxesOverlap(a, { x: 0, y: 2, w: 3, h: 2 })).toBe(false);
    expect(boxesOverlap(a, { x: 2, y: 1, w: 3, h: 2 })).toBe(true);
  });
});

describe('saveDashboardSchema', () => {
  it('fills the defaults', () => {
    expect(parse([component({ titleEn: ' ' })]).data).toMatchObject({
      folder: 'private',
      nameEn: null,
      components: [{ measure: 'count', titleEn: null }],
    });
  });

  it('1 to 12 components', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => component({ y: i * 2 }));
    expect(parse([]).success).toBe(false);
    expect(parse(many(DASHBOARD_LIMITS.maxComponents)).success).toBe(true);
    expect(parse(many(DASHBOARD_LIMITS.maxComponents + 1)).success).toBe(false);
  });

  it('refuses overlaps, too small ones and ones beside the grid', () => {
    expect(paths([component(), component({ x: 2 })])).toEqual(['components.1.x']);
    expect(paths([component({ type: 'bar' })])).toEqual(['components.0.h']);
    expect(paths([component({ x: 10 })])).toEqual(['components.0.w']);
  });

  it('checks the value: a donut only counts and sums', () => {
    const chart = { type: 'donut', w: 6, h: 5 };
    expect(paths([component({ ...chart, measure: 'sum:Amount' })])).toEqual([]);
    expect(paths([component({ ...chart, measure: 'avg:Amount' })])).toEqual([
      'components.0.measure',
    ]);
    expect(parse([component({ measure: 'drop:Amount' })]).success).toBe(false);
  });

  it('an id only once', () => {
    expect(paths([component({ id: reportId }), component({ id: reportId, x: 3 })])).toEqual([
      'components.1.id',
    ]);
  });
});
