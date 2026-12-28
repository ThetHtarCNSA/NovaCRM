import {
  canBeListColumn,
  checkFilterCondition,
  type FilterCondition,
  filterLogicNode,
  type FilterOperator,
  type ListView,
  type ListViewStatus,
} from '@novacrm/shared';
import { type RawBuilder, type Selectable, type Transaction } from 'kysely';
import type { AuthContext } from '../../common/http';
import type { Database, ListViewsTable } from '../../database/database';
import { loadDateContext } from '../tenants/date-context';
import { type CheckedCondition, conditionSql, filterSql } from './filter-sql';
import type { RecordField } from './record-fields';

type Trx = Transaction<Database>;

/** What reading a view needs to know about the caller and the object. */
export interface ListViewScope {
  trx: Trx;
  auth: AuthContext;
  object: { id: string };
  fields: RecordField[];
  readable: (objectId: string) => Promise<boolean>;
}

interface StoredCondition {
  fieldId: string | null;
  operator: FilterOperator;
  values: string[];
}

export interface StoredListView {
  row: Selectable<ListViewsTable>;
  columnIds: string[];
  conditions: StoredCondition[];
}

/** The caller's own views of the object and the shared ones, by name (or only `id`). */
export async function loadListViews(
  { trx, auth, object }: Pick<ListViewScope, 'trx' | 'auth' | 'object'>,
  id?: string,
): Promise<StoredListView[]> {
  let query = trx
    .selectFrom('list_views')
    .selectAll()
    .where('object_id', '=', object.id)
    .where((eb) => eb.or([eb('owner_id', '=', auth.userId), eb('shared', '=', true)]));
  if (id !== undefined) query = query.where('id', '=', id);
  const rows = await query.orderBy('name').orderBy('id').execute();
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const columns = await trx
    .selectFrom('list_view_columns')
    .select(['list_view_id', 'field_id'])
    .where('list_view_id', 'in', ids)
    .orderBy('sort_order')
    .execute();
  const filters = await trx
    .selectFrom('list_view_filters')
    .select(['list_view_id', 'field_id', 'operator', 'filter_values'])
    .where('list_view_id', 'in', ids)
    .orderBy('position')
    .execute();
  return rows.map((row) => ({
    row,
    columnIds: columns.filter((c) => c.list_view_id === row.id).map((c) => c.field_id),
    conditions: filters
      .filter((f) => f.list_view_id === row.id)
      .map((f) => ({ fieldId: f.field_id, operator: f.operator, values: f.filter_values })),
  }));
}

/** Lookups are filtered by the related record's name: only when the caller may read it. */
export async function canFilterBy(
  scope: Pick<ListViewScope, 'readable'>,
  field: RecordField,
): Promise<boolean> {
  return field.visible && (!field.relatedObjectId || (await scope.readable(field.relatedObjectId)));
}

export interface ResolvedListView {
  view: ListView;
  /** The filter; null without conditions. Only meaningful when view.status is 'ok'. */
  where: RawBuilder<boolean> | null;
}

/** The view as the caller sees it: hidden fields are not named, only reported by `status`. */
export async function resolveListView(
  scope: ListViewScope,
  stored: StoredListView,
): Promise<ResolvedListView> {
  const { row } = stored;
  const visible = (id: string | null) => scope.fields.find((f) => f.id === id && f.visible);

  const checked: CheckedCondition[] = [];
  const conditions: ListView['conditions'] = [];
  for (const { fieldId, operator, values } of stored.conditions) {
    const field = scope.fields.find((f) => f.id === fieldId);
    let status: ListViewStatus = 'needs_fix';
    if (field && !(await canFilterBy(scope, field))) status = 'no_access';
    else if (field) {
      const result = checkFilterCondition(field, { operator, values });
      if (result.ok) {
        status = 'ok';
        checked.push({ field, operator, values: result.values });
      }
    }
    conditions.push({
      field: field?.visible ? field.apiName : null,
      operator,
      // The value could tell something about a field the caller cannot see.
      values: status === 'no_access' ? [] : values,
      status,
    });
  }
  const logic = filterLogicNode(row.filter_logic, conditions.length);
  const status: ListViewStatus =
    !logic.ok || conditions.some((c) => c.status === 'needs_fix')
      ? 'needs_fix'
      : conditions.some((c) => c.status === 'no_access')
        ? 'no_access'
        : 'ok';

  let where: RawBuilder<boolean> | null = null;
  if (status === 'ok' && logic.ok && checked.length > 0) {
    const dates = await loadDateContext(scope.trx);
    where = filterSql(
      logic.node,
      checked.map((c) => conditionSql(c, dates)),
    );
  }

  const sort = visible(row.sort_field_id);
  return {
    view: {
      id: row.id,
      name: row.name,
      shared: row.shared,
      editable: row.shared ? scope.auth.isAdmin : row.owner_id === scope.auth.userId,
      status,
      conditions,
      logic: row.filter_logic,
      columns: stored.columnIds.flatMap((id) => {
        const field = visible(id);
        return field && canBeListColumn(field.type) ? [field.apiName] : [];
      }),
      sort: sort ? { field: sort.apiName, dir: row.sort_dir } : null,
      kanban: {
        groupBy: visible(row.kanban_group_field_id)?.apiName ?? null,
        sumField: visible(row.kanban_sum_field_id)?.apiName ?? null,
      },
    },
    where,
  };
}

/** A condition's row values, for the insert. */
export const storedFilter = (condition: FilterCondition, fieldId: string, values: string[]) => ({
  field_id: fieldId,
  operator: condition.operator,
  filter_values: JSON.stringify(values),
});
