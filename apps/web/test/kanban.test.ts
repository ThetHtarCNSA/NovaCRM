import type { KanbanResponse, RecordDescribeField, RecordDetail } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import { downloadFileName } from '../lib/api-error';
import { addCards, addDecimals, findCard, kanbanQuery, moveCard } from '../lib/kanban';
import { exportQuery, parseListState } from '../lib/record-list';

const card = (id: string, amount: string | null) =>
  ({
    id,
    name: id,
    fields: { Amt: { value: amount, display: amount } },
  }) as unknown as RecordDetail;
const column = (value: string, sum: string, records: RecordDetail[], count = records.length) => ({
  value,
  labelJa: value,
  labelEn: value,
  isActive: true,
  count,
  sum,
  sumDisplay: `¥${sum}`,
  records,
  nextCursor: null,
});
const board: KanbanResponse = {
  groupBy: 'St',
  sumField: 'Amt',
  totalCount: 12,
  columns: [
    column('New', '30', [card('a', '10'), card('b', '20')]),
    column('Won', '0', [card('c', null)], 10),
  ],
};
const sumField = {
  apiName: 'Amt',
  type: 'currency',
  decimalPlaces: 0,
  config: {},
  picklistValues: [],
} as unknown as RecordDescribeField;
const options = { sumField, locale: 'ja' } as const;
const shape = (b: KanbanResponse) =>
  b.columns.map((c) => [c.value, c.count, c.sum, c.records.map((r) => r.id)]);

describe('addDecimals', () => {
  it.each([
    ['0.1', '0.2', '0.3'],
    ['9999999999999999', '2', '10000000000000001'],
    ['10', '-10', '0'],
    ['1.05', '-2', '-0.95'],
    ['-0.5', '-0.5', '-1'],
    ['0', '0', '0'],
  ])('%s + %s = %s', (a, b, sum) => {
    expect(addDecimals(a, b)).toBe(sum);
  });
});

describe('moveCard', () => {
  it('moves the card with its count and amount', () => {
    const moved = moveCard(board, 'a', { column: 'Won', index: 0 }, options);
    expect(shape(moved)).toEqual([
      ['New', 1, '20', ['b']],
      ['Won', 11, '10', ['a', 'c']],
    ]);
    expect(moved.columns[1]!.sumDisplay).toBe('¥10');
    expect(shape(board)[0]).toEqual(['New', 2, '30', ['a', 'b']]);
  });

  it('back to its place after a refusal, although another card moved meanwhile', () => {
    const place = findCard(board, 'b')!.place;
    const both = moveCard(
      moveCard(board, 'b', { column: 'Won', index: 0 }, options),
      'c',
      { column: 'New', index: 0 },
      options,
    );
    expect(shape(moveCard(both, 'b', place, options))).toEqual([
      ['New', 3, '30', ['c', 'b', 'a']],
      ['Won', 9, '0', []],
    ]);
  });

  it('the saved record replaces the card (a new amount counts)', () => {
    const { place } = findCard(board, 'a')!;
    const saved = moveCard(board, 'a', place, { ...options, record: card('a', '15') });
    expect(shape(saved)[0]).toEqual(['New', 2, '35', ['a', 'b']]);
  });

  it('ignores unknown cards and columns', () => {
    expect(moveCard(board, 'x', { column: 'Won', index: 0 }, options)).toBe(board);
    expect(moveCard(board, 'a', { column: 'x', index: 0 }, options)).toBe(board);
  });
});

describe('addCards and queries', () => {
  it('adds each card once', () => {
    const more = addCards(board, { ...column('New', '30', [card('b', '20'), card('d', '1')]) });
    expect(shape(more)[0]).toEqual(['New', 2, '30', ['a', 'b', 'd']]);
  });

  it('builds the API queries (no cursor in the export)', () => {
    const state = parseListState({ view: 'mine', q: 'x', sort: 'Name', c: 'abc', group: 'G' });
    expect(kanbanQuery(state, 'ja')).toBe('locale=ja&view=mine&q=x&sort=Name&dir=asc&groupBy=G');
    expect(kanbanQuery(parseListState({}), 'ja', { column: '', cursor: 'c' })).toBe(
      'locale=ja&column=&cursor=c',
    );
    expect(exportQuery(state, 'ja')).toBe('locale=ja&view=mine&q=x&sort=Name&dir=asc');
  });

  it('reads the Japanese file name of a download', () => {
    const header = `attachment; filename="__.csv"; filename*=UTF-8''${encodeURIComponent('取引先.csv')}`;
    expect(downloadFileName(header)).toBe('取引先.csv');
    expect(downloadFileName('attachment')).toBeNull();
    expect(downloadFileName("attachment; filename*=UTF-8''%E3")).toBeNull();
  });
});
