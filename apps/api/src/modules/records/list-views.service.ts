import { Injectable } from '@nestjs/common';
import {
  canBeListColumn,
  checkFilterCondition,
  filterLogicNode,
  isBuiltInListView,
  isKanbanGroupField,
  isKanbanSumField,
  type LastListViewInput,
  LIST_VIEW_LIMITS,
  type ListView,
  type ListViewInput,
  type ListViewsResponse,
  SORTABLE_FIELD_TYPES,
} from '@novacrm/shared';
import { sql } from 'kysely';
import { AppError, type FieldError } from '../../common/app-error';
import {
  canFilterBy,
  loadListViews,
  resolveListView,
  type StoredListView,
  storedFilter,
} from './list-view-store';
import type { RecordField } from './record-fields';
import { type ObjectScope, RecordsService } from './records.service';

/**
 * List views of an object. Needs read access to the object. A user sees their
 * own views and the shared ones; a private view is unknown (404) to everybody
 * else, admins too. Only admins may share a view and change shared views. A view never
 * gives access: records and fields are checked as in every list.
 */
@Injectable()
export class ListViewsService {
  constructor(private readonly records: RecordsService) {}

  async list(objectApiName: string): Promise<ListViewsResponse> {
    const scope = await this.records.openScope(objectApiName);
    const views: ListView[] = [];
    for (const stored of await loadListViews(scope)) {
      views.push((await resolveListView(scope, stored)).view);
    }
    const last = await scope.trx
      .selectFrom('user_list_view_state')
      .select(['built_in', 'list_view_id', 'display'])
      .where('user_id', '=', scope.auth.userId)
      .where('object_id', '=', scope.object.id)
      .executeTakeFirst();
    // A shared view may have been made private since.
    const key = last?.built_in ?? views.find((v) => v.id === last?.list_view_id)?.id;
    return { views, last: { view: key ?? 'all', display: last?.display ?? 'table' } };
  }

  async create(objectApiName: string, input: ListViewInput): Promise<ListView> {
    const scope = await this.records.openScope(objectApiName, true);
    this.assertMayShare(scope, input.shared);
    const max = LIST_VIEW_LIMITS.maxPerUser;
    const { n } = await scope.trx
      .selectFrom('list_views')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('object_id', '=', scope.object.id)
      .where('owner_id', '=', scope.auth.userId)
      .executeTakeFirstOrThrow();
    if (Number(n) >= max) throw new AppError(409, 'LIST_VIEW_LIMIT', { max });
    const checked = await this.check(scope, input);
    const { id } = await scope.trx
      .insertInto('list_views')
      .values({
        tenant_id: scope.auth.tenantId,
        object_id: scope.object.id,
        owner_id: scope.auth.userId,
        ...checked.row,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.saveParts(scope, id, checked);
    return this.read(scope, id);
  }

  async update(objectApiName: string, id: string, input: ListViewInput): Promise<ListView> {
    const scope = await this.records.openScope(objectApiName, true);
    await this.editable(scope, id);
    this.assertMayShare(scope, input.shared);
    const checked = await this.check(scope, input);
    await scope.trx.updateTable('list_views').set(checked.row).where('id', '=', id).execute();
    await scope.trx.deleteFrom('list_view_columns').where('list_view_id', '=', id).execute();
    await scope.trx.deleteFrom('list_view_filters').where('list_view_id', '=', id).execute();
    await this.saveParts(scope, id, checked);
    return this.read(scope, id);
  }

  async rename(objectApiName: string, id: string, name: string): Promise<ListView> {
    const scope = await this.records.openScope(objectApiName, true);
    await this.editable(scope, id);
    await scope.trx.updateTable('list_views').set({ name }).where('id', '=', id).execute();
    return this.read(scope, id);
  }

  async remove(objectApiName: string, id: string): Promise<void> {
    const scope = await this.records.openScope(objectApiName, true);
    await this.editable(scope, id);
    await scope.trx.deleteFrom('list_views').where('id', '=', id).execute();
  }

  /** Remembers the view the user is looking at. */
  async setLast(objectApiName: string, { view, display }: LastListViewInput): Promise<void> {
    const scope = await this.records.openScope(objectApiName, true);
    const builtIn = isBuiltInListView(view) ? view : null;
    if (!builtIn) await this.find(scope, view);
    const state = { built_in: builtIn, list_view_id: builtIn ? null : view, display };
    await scope.trx
      .insertInto('user_list_view_state')
      .values({
        tenant_id: scope.auth.tenantId,
        user_id: scope.auth.userId,
        object_id: scope.object.id,
        ...state,
      })
      .onConflict((oc) => oc.columns(['tenant_id', 'user_id', 'object_id']).doUpdateSet(state))
      .execute();
  }

  private async read(scope: ObjectScope, id: string): Promise<ListView> {
    return (await resolveListView(scope, await this.find(scope, id))).view;
  }

  private async find(scope: ObjectScope, id: string): Promise<StoredListView> {
    const [stored] = await loadListViews(scope, id);
    if (!stored) throw new AppError(404, 'NOT_FOUND');
    return stored;
  }

  private async editable(scope: ObjectScope, id: string): Promise<void> {
    // One change of a view at a time (its columns and filters are replaced).
    await sql`select 1 from list_views where id = ${id} for update`.execute(scope.trx);
    const { row } = await this.find(scope, id);
    if (row.shared && !scope.auth.isAdmin) throw new AppError(403, 'AUTH_FORBIDDEN');
  }

  private assertMayShare(scope: ObjectScope, shared: boolean): void {
    if (shared && !scope.auth.isAdmin) throw new AppError(403, 'AUTH_FORBIDDEN');
  }

  /** Checks every field, operator and value; 400 with all problems. */
  private async check(scope: ObjectScope, input: ListViewInput) {
    const errors: FieldError[] = [];
    const find = (name: string, path: string): RecordField | null => {
      const field = scope.fields.find(
        (f) => f.visible && f.apiName.toLowerCase() === name.toLowerCase(),
      );
      if (!field) errors.push({ path, code: 'FIELD_UNKNOWN' });
      return field ?? null;
    };

    const filters: ReturnType<typeof storedFilter>[] = [];
    for (const [i, condition] of input.conditions.entries()) {
      const field = find(condition.field, `conditions.${i}.field`);
      if (!field) continue;
      if (!(await canFilterBy(scope, field))) {
        errors.push({ path: `conditions.${i}.field`, code: 'FIELD_NOT_FILTERABLE' });
        continue;
      }
      const result = checkFilterCondition(field, condition);
      if (result.ok) filters.push(storedFilter(condition, field.id, result.values));
      else {
        const at = result.code === 'FIELD_NOT_FILTERABLE' ? 'operator' : 'values';
        errors.push({ path: `conditions.${i}.${at}`, code: result.code });
      }
    }
    const logic = filterLogicNode(input.logic, input.conditions.length);
    if (!logic.ok) {
      errors.push({ path: 'logic', code: 'FIELD_INVALID', message: logic.error.message });
    }

    const columnIds: string[] = [];
    for (const [i, name] of input.columns.entries()) {
      const path = `columns.${i}`;
      const field = find(name, path);
      if (!field) continue;
      if (!canBeListColumn(field.type)) errors.push({ path, code: 'FIELD_NOT_LIST_COLUMN' });
      else if (columnIds.includes(field.id)) errors.push({ path, code: 'FIELD_DUPLICATE' });
      else columnIds.push(field.id);
    }

    const sort = input.sort && find(input.sort.field, 'sort.field');
    if (sort && !(SORTABLE_FIELD_TYPES.includes(sort.type) && (await canFilterBy(scope, sort)))) {
      errors.push({ path: 'sort.field', code: 'FIELD_NOT_SORTABLE' });
    }
    const { groupBy, sumField } = input.kanban;
    const group = groupBy === null ? null : find(groupBy, 'kanban.groupBy');
    if (group && !isKanbanGroupField(group)) {
      errors.push({ path: 'kanban.groupBy', code: 'FIELD_INVALID' });
    }
    const sum = sumField === null ? null : find(sumField, 'kanban.sumField');
    if (sum && !isKanbanSumField(sum)) {
      errors.push({ path: 'kanban.sumField', code: 'FIELD_INVALID' });
    }
    if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);

    return {
      row: {
        name: input.name,
        shared: input.shared,
        filter_logic: input.logic,
        sort_field_id: sort?.id ?? null,
        sort_dir: input.sort?.dir ?? 'asc',
        kanban_group_field_id: group?.id ?? null,
        kanban_sum_field_id: sum?.id ?? null,
      } as const,
      columnIds,
      filters,
    };
  }

  private async saveParts(
    scope: ObjectScope,
    id: string,
    parts: { columnIds: string[]; filters: ReturnType<typeof storedFilter>[] },
  ): Promise<void> {
    const keys = { tenant_id: scope.auth.tenantId, list_view_id: id, object_id: scope.object.id };
    await scope.trx
      .insertInto('list_view_columns')
      .values(parts.columnIds.map((field_id, i) => ({ ...keys, field_id, sort_order: i })))
      .execute();
    if (parts.filters.length === 0) return;
    await scope.trx
      .insertInto('list_view_filters')
      .values(parts.filters.map((filter, i) => ({ ...keys, ...filter, position: i + 1 })))
      .execute();
  }
}
