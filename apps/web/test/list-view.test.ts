import type { ListView, ListViewsResponse, RecordDescribeField } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  effectiveSort,
  filterLogicProblem,
  listViewBody,
  listViewForm,
  moveBy,
  resolveListView,
  viewColumns,
  viewState,
  withConditionField,
} from '../lib/list-view';
import { type ListState, parseListState, sortState } from '../lib/record-list';

const view: ListView = {
  id: 'v1',
  name: '大型案件',
  shared: false,
  editable: true,
  status: 'ok',
  conditions: [
    { field: 'Amount', operator: 'gte', values: ['1000'], status: 'ok' },
    { field: null, operator: 'eq', values: ['x'], status: 'needs_fix' },
  ],
  logic: '1 OR 2',
  columns: ['Name', 'Amount'],
  sort: { field: 'Amount', dir: 'desc' },
  kanban: { groupBy: 'StageName', sumField: null },
};
const field = (apiName: string, type: RecordDescribeField['type']) =>
  ({ apiName, type }) as RecordDescribeField;
const fields = [field('Name', 'text'), field('Amount', 'currency'), field('Done', 'checkbox')];
const response = (last: ListViewsResponse['last']): ListViewsResponse => ({ views: [view], last });
const url = (params: Record<string, string>): ListState => parseListState(params);

describe('resolveListView', () => {
  const all = { view: 'all', display: 'table' } as const;

  it('without a view in the URL: the last one, nothing to remember', () => {
    const result = resolveListView(url({}), response({ view: 'v1', display: 'kanban' }));
    expect(result.current).toEqual({ key: 'v1', view });
    expect(result.state).toMatchObject({ view: 'v1', display: 'kanban' });
    expect(result.remember).toBe(false);
  });

  it('the URL wins, and is remembered when it differs', () => {
    expect(resolveListView(url({ view: 'mine' }), response(all))).toMatchObject({
      current: { key: 'mine', view: null },
      remember: true,
      missing: false,
    });
    expect(resolveListView(url({ view: 'all' }), response(all)).remember).toBe(false);
    const board = resolveListView(url({ view: 'all', display: 'kanban' }), response(all));
    expect(board.remember).toBe(true);
  });

  it('a view that is gone: all records from the first page, not remembered', () => {
    const result = resolveListView(url({ view: 'gone', c: 'abc' }), response(all));
    expect(result).toMatchObject({ missing: true, remember: false, current: { key: 'all' } });
    expect(result.state.cursors).toEqual([]);
  });
});

describe('order and columns', () => {
  it('a click on the column the view sorts by flips its direction', () => {
    const state = url({ view: 'v1' });
    const sort = effectiveSort(state, view);
    expect(sort).toEqual({ field: 'Amount', dir: 'desc' });
    expect(sortState(state, 'Amount', sort)).toMatchObject({ sort: 'Amount', dir: 'asc' });
    expect(sortState(state, 'Name', sort)).toMatchObject({ sort: 'Name', dir: 'asc' });
    expect(viewState({ ...state, sort: 'Name', cursors: ['a'], q: 'x' }, 'all')).toMatchObject({
      view: 'all',
      sort: null,
      cursors: [],
      q: 'x',
    });
  });

  it('uses the default columns when the view has none left', () => {
    const describe = { fields, listColumns: ['Name'] };
    const names = (v: ListView | null) => viewColumns(describe, v).map((f) => f.apiName);
    expect(names(view)).toEqual(['Name', 'Amount']);
    expect(names({ ...view, columns: [] })).toEqual(['Name']);
    expect(names(null)).toEqual(['Name']);
  });
});

describe('editor form', () => {
  it('marks the broken condition until another field is chosen', () => {
    const form = listViewForm(view, { listColumns: ['Name'] });
    expect(form.conditions.map((c) => [c.field, c.problem])).toEqual([
      ['Amount', null],
      ['', 'needs_fix'],
    ]);
    expect(withConditionField(form.conditions[1]!, fields[2]!)).toMatchObject({
      field: 'Done',
      operator: 'eq',
      values: ['true'],
      problem: null,
    });
  });

  it('builds the body: full-width numbers, no value for blank, logic only with conditions', () => {
    const form = listViewForm(view, { listColumns: ['Name'] });
    form.conditions = [
      { key: 0, field: 'Amount', operator: 'gte', values: ['１２，０００'], problem: null },
      { key: 1, field: 'Name', operator: 'blank', values: ['old'], problem: null },
    ];
    expect(listViewBody(form, fields)).toEqual({
      name: '大型案件',
      shared: false,
      conditions: [
        { field: 'Amount', operator: 'gte', values: ['12000'] },
        { field: 'Name', operator: 'blank', values: [] },
      ],
      logic: '1 OR 2',
      columns: ['Name', 'Amount'],
      sort: { field: 'Amount', dir: 'desc' },
      kanban: { groupBy: 'StageName', sumField: null },
    });
    expect(listViewBody({ ...form, conditions: [] }, fields).logic).toBeNull();
  });

  it('checks the logic while typing', () => {
    const form = listViewForm(view, { listColumns: ['Name'] });
    expect(filterLogicProblem(form, 'ja')).toBeNull();
    expect(filterLogicProblem({ ...form, logic: '1 AND 3' }, 'ja')).toContain('条件 3');
    expect(filterLogicProblem({ ...form, logic: '' }, 'ja')).toBeNull();
  });

  it('moves columns one place', () => {
    expect(moveBy(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveBy(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
});
