import {
  BUILT_IN_LIST_VIEWS,
  type BuiltInListView,
  canBeListColumn,
  type FilterCondition,
  type FilterOperator,
  filterOperatorsOf,
  filterValueKind,
  isBuiltInListView,
  isKanbanGroupField,
  isKanbanSumField,
  type ListView,
  type ListViewCondition,
  type ListViewsResponse,
  needsFilterValue,
  parseFilterLogic,
  type RecordDescribeField,
  type RecordObjectDescribe,
} from '@novacrm/shared';
import { normalizeNumberInput } from './record-form';
import type { ListState } from './record-list';

/*
 * List views without React: which view a page shows, and the editor's form.
 * The filter rules themselves are in packages/shared (filters.ts, filter-logic.ts).
 */

export interface CurrentListView {
  /** 'all', 'mine', 'recent' or the id of `view`. */
  key: string;
  /** null for a built-in view. */
  view: ListView | null;
}

/**
 * The view and display of a list page: from the URL, else what the user used
 * last. `missing`: the URL names a view that is gone (deleted or no longer
 * shared), so 「すべて」 is shown. `remember`: the choice must be saved.
 */
export function resolveListView(
  state: ListState,
  { views, last }: ListViewsResponse,
): { current: CurrentListView; state: ListState; missing: boolean; remember: boolean } {
  const find = (key: string): CurrentListView | null => {
    if (isBuiltInListView(key)) return { key, view: null };
    const view = views.find((v) => v.id === key);
    return view ? { key, view } : null;
  };
  const requested = state.view === null ? null : find(state.view);
  const missing = state.view !== null && requested === null;
  const current = requested ?? (missing ? null : find(last.view)) ?? { key: 'all', view: null };
  const display = state.view === null ? last.display : state.display;
  return {
    current,
    // Cursors belong to the view of the URL.
    state: { ...state, view: current.key, display, ...(missing ? { cursors: [], skip: 0 } : {}) },
    missing,
    remember: !missing && (current.key !== last.view || display !== last.display),
  };
}

export const BUILT_IN_VIEW_LABELS = {
  all: 'viewAll',
  mine: 'viewMine',
  recent: 'viewRecent',
} as const satisfies Record<BuiltInListView, string>;

export { BUILT_IN_LIST_VIEWS };

/** State after choosing another view: its own order, first page; search and display stay. */
export function viewState(state: ListState, view: string): ListState {
  return { ...state, view, sort: null, dir: 'desc', cursors: [], skip: 0 };
}

/** The order the list shows: chosen by a click on a column, else the view's own. */
export function effectiveSort(
  state: ListState,
  view: ListView | null,
): { field: string; dir: 'asc' | 'desc' } | null {
  return state.sort ? { field: state.sort, dir: state.dir } : (view?.sort ?? null);
}

/** Columns of the table: the view's (those the user can see), else the object's default. */
export function viewColumns(
  describe: Pick<RecordObjectDescribe, 'fields' | 'listColumns'>,
  view: ListView | null,
): RecordDescribeField[] {
  const names = view && view.columns.length > 0 ? view.columns : describe.listColumns;
  return names.flatMap((name) => describe.fields.find((f) => f.apiName === name) ?? []);
}

// --- editor ----------------------------------------------------------------------------

export interface ConditionForm {
  /** Stable React key. */
  key: number;
  /** '' until a field is chosen, or when the stored one is gone. */
  field: string;
  operator: FilterOperator;
  values: string[];
  /** Why the stored field is not named (shown until another field is chosen). */
  problem: 'needs_fix' | 'no_access' | null;
}

export interface ListViewForm {
  name: string;
  shared: boolean;
  conditions: ConditionForm[];
  logic: string;
  columns: string[];
  sortField: string;
  sortDir: 'asc' | 'desc';
  groupBy: string;
  sumField: string;
}

type Field = Pick<RecordDescribeField, 'type' | 'relatedObject'>;

/** Lookups are compared by the related record's name, so it must be readable. */
export const canFilterField = (field: Field) =>
  filterOperatorsOf(field.type).length > 0 && field.relatedObject?.readable !== false;

/** Choices of the editor's selects. */
export function listViewFieldChoices(fields: readonly RecordDescribeField[]) {
  return {
    filter: fields.filter(canFilterField),
    column: fields.filter((f) => canBeListColumn(f.type)),
    sort: fields.filter((f) => f.sortable),
    group: fields.filter(isKanbanGroupField),
    sum: fields.filter(isKanbanSumField),
  };
}

export function listViewForm(
  view: ListView | null,
  describe: Pick<RecordObjectDescribe, 'listColumns'>,
): ListViewForm {
  return {
    name: view?.name ?? '',
    shared: view?.shared ?? false,
    conditions: conditionForms(view?.conditions ?? []),
    logic: view?.logic ?? '',
    columns: view && view.columns.length > 0 ? view.columns : describe.listColumns,
    sortField: view?.sort?.field ?? '',
    sortDir: view?.sort?.dir ?? 'asc',
    groupBy: view?.kanban.groupBy ?? '',
    sumField: view?.kanban.sumField ?? '',
  };
}

/** Another field: its first operator, and no value (the kinds differ). */
export function withConditionField(
  condition: ConditionForm,
  field: Pick<RecordDescribeField, 'apiName' | 'type'>,
): ConditionForm {
  const operator = filterOperatorsOf(field.type)[0]!;
  const values = filterValueKind(field.type) === 'checkbox' ? ['true'] : [];
  return { ...condition, field: field.apiName, operator, values, problem: null };
}

type FilterForm = Pick<ListViewForm, 'conditions' | 'logic'>;

/** The filter part of a list view or report body. */
export function filterBody(
  form: FilterForm,
  fields: readonly Pick<RecordDescribeField, 'apiName' | 'type'>[],
) {
  return {
    conditions: form.conditions.map((c): FilterCondition => {
      const type = fields.find((f) => f.apiName === c.field)?.type;
      const numeric = type !== undefined && filterValueKind(type) === 'number';
      const values = needsFilterValue(c.operator) ? c.values : [];
      return {
        field: c.field,
        operator: c.operator,
        values: numeric ? values.map(normalizeNumberInput) : values,
      };
    }),
    logic: form.conditions.length > 0 ? form.logic.trim() || null : null,
  };
}

/** The editor's rows of stored conditions. */
export const conditionForms = (conditions: readonly ListViewCondition[]): ConditionForm[] =>
  conditions.map((c, key) => ({
    key,
    field: c.field ?? '',
    operator: c.operator,
    values: c.values,
    problem: c.status === 'ok' ? null : c.status,
  }));

/** Body of POST / PUT …/list-views. A condition without a field is refused by the API. */
export function listViewBody(form: ListViewForm, fields: readonly RecordDescribeField[]) {
  return {
    name: form.name.trim(),
    shared: form.shared,
    ...filterBody(form, fields),
    columns: form.columns,
    sort: form.sortField ? { field: form.sortField, dir: form.sortDir } : null,
    kanban: { groupBy: form.groupBy || null, sumField: form.sumField || null },
  };
}

/** The problem of the filter logic as typed; null when it is fine or blank. */
export function filterLogicProblem(form: FilterForm, locale: string): string | null {
  if (form.conditions.length === 0 || form.logic.trim() === '') return null;
  const result = parseFilterLogic(form.logic.trim(), form.conditions.length);
  if (result.ok) return null;
  return locale === 'en' ? result.error.message.en : result.error.message.ja;
}

/** Moves the item one place; the same list when it cannot move. */
export function moveBy<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (index < 0 || target < 0 || target >= list.length) return [...list];
  const next = [...list];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}
