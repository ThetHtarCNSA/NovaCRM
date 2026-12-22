import type { FieldSummary } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  isLayoutChanged,
  isLockedInLayout,
  layoutBody,
  layoutRowsFrom,
  moveLayoutRow,
  toggleLayoutRow,
} from '../lib/page-layout';

function field(
  apiName: string,
  sortOrder: number,
  extra: Partial<FieldSummary> = {},
): FieldSummary {
  return {
    id: `id-${apiName}`,
    apiName,
    labelJa: apiName,
    labelEn: apiName,
    type: 'text',
    isCustom: apiName.endsWith('__c'),
    isNameField: false,
    required: false,
    unique: false,
    caseSensitive: false,
    externalId: false,
    defaultValue: null,
    length: 255,
    decimalPlaces: null,
    visibleLines: null,
    description: null,
    helpText: null,
    trackHistory: false,
    sortOrder,
    inLayout: false,
    config: {},
    picklistValues: [],
    ...extra,
  };
}

const name = field('Name', 10, { isNameField: true, required: true });
const a = field('A__c', 20);
const b = field('B__c', 30);
const c = field('C__c', 40);
const req = field('Req__c', 50, { required: true });

const object = {
  fields: [c, a, name, b, req],
  layout: {
    id: 'layout-1',
    apiName: 'default',
    labelJa: 'レイアウト',
    labelEn: 'Layout',
    items: [
      { fieldId: b.id, fieldApiName: b.apiName, sortOrder: 10 },
      { fieldId: name.id, fieldApiName: name.apiName, sortOrder: 20 },
      { fieldId: req.id, fieldApiName: req.apiName, sortOrder: 30 },
    ],
  },
};

const names = (rows: { field: FieldSummary }[]) => rows.map((r) => r.field.apiName);

describe('layoutRowsFrom', () => {
  it('lists layout fields in layout order, then the hidden ones by field order', () => {
    const rows = layoutRowsFrom(object);
    expect(names(rows)).toEqual(['B__c', 'Name', 'Req__c', 'A__c', 'C__c']);
    expect(rows.map((r) => r.shown)).toEqual([true, true, true, false, false]);
  });

  it('shows locked fields even when the layout misses them', () => {
    const rows = layoutRowsFrom({ fields: [a, name], layout: null });
    expect(rows.find((r) => r.field.apiName === 'Name')?.shown).toBe(true);
  });
});

describe('moveLayoutRow', () => {
  const rows = layoutRowsFrom(object);

  it('moves a row up or down', () => {
    expect(names(moveLayoutRow(rows, 1, -1))).toEqual(['Name', 'B__c', 'Req__c', 'A__c', 'C__c']);
    expect(names(moveLayoutRow(rows, 3, 1))).toEqual(['B__c', 'Name', 'Req__c', 'C__c', 'A__c']);
  });

  it('does nothing at the ends and does not change the input', () => {
    expect(names(moveLayoutRow(rows, 0, -1))).toEqual(names(rows));
    expect(names(moveLayoutRow(rows, 4, 1))).toEqual(names(rows));
    moveLayoutRow(rows, 1, -1);
    expect(names(rows)).toEqual(['B__c', 'Name', 'Req__c', 'A__c', 'C__c']);
  });
});

describe('toggleLayoutRow', () => {
  it('shows and hides optional fields', () => {
    const rows = toggleLayoutRow(toggleLayoutRow(layoutRowsFrom(object), a.id), b.id);
    expect(layoutBody(rows).fields).toEqual(['Name', 'Req__c', 'A__c']);
  });

  it('never hides the record name or a required field', () => {
    expect(isLockedInLayout(name)).toBe(true);
    expect(isLockedInLayout(req)).toBe(true);
    expect(isLockedInLayout(a)).toBe(false);
    const rows = toggleLayoutRow(toggleLayoutRow(layoutRowsFrom(object), name.id), req.id);
    expect(layoutBody(rows).fields).toEqual(['B__c', 'Name', 'Req__c']);
  });
});

describe('isLayoutChanged', () => {
  const saved = layoutRowsFrom(object);

  it('is false for the same order and shown fields', () => {
    expect(isLayoutChanged(saved, layoutRowsFrom(object))).toBe(false);
  });

  it('is true after a reorder or show/hide of a shown field', () => {
    expect(isLayoutChanged(saved, moveLayoutRow(saved, 1, -1))).toBe(true);
    expect(isLayoutChanged(saved, toggleLayoutRow(saved, a.id))).toBe(true);
  });

  it('ignores reordering hidden fields only', () => {
    expect(isLayoutChanged(saved, moveLayoutRow(saved, 3, 1))).toBe(false);
  });
});
