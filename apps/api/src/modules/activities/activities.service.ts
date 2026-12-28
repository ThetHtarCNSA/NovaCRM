import { Injectable } from '@nestjs/common';
import {
  ACTIVITY_LIST_LIMITS,
  ACTIVITY_SECTIONS,
  ACTIVITY_WHO_OBJECTS,
  type ActivityInput,
  type ActivityListResponse,
  type ActivityRecordRef,
  type ActivityRelatedObject,
  activitySchemaOf,
  type ActivitySection,
  type ActivitySummary,
  MY_TASKS_LIMIT,
  type MyTasksResponse,
  type RecordLocale,
  taskDueGroup,
  type TaskSummary,
  tenantTimeZone,
  tenantToday,
} from '@novacrm/shared';
import { z } from 'zod';
import { AppError, type FieldError } from '../../common/app-error';
import { pageOf, parsePaging } from '../../common/paging';
import { toFieldErrors } from '../../common/zod-validation.pipe';
import { TenantDbService } from '../../database/tenant-db.service';
import { PermissionService } from '../permissions/permission.service';
import { type ObjectScope, RecordsService } from '../records/records.service';
import { loadUserRefs } from '../records/user-refs';
import { ActivityAccess } from './activity-access';
import {
  type ActivityRow,
  anchorObjectIds,
  findActivity,
  listOpenTasks,
  listTimeline,
  ofRecord,
  openTasksOf,
  TIMELINE_CURSOR,
} from './activity-query';

/**
 * ToDos and events (Milestone 6-D). Rules:
 * - See: read access to the 関連先, else to the 名前; without both, only the
 *   assignee, the creator and admins. Hidden = 404, like the record itself.
 * - Create: 「活動の編集」 + that same access.
 * - Change / delete: 「活動の編集」 + one of assignee, creator, admin, edit
 *   access to the record.
 * - Complete / reopen: whoever may change it, and always its assignee.
 * - Objects with "Allow Activities" off: 404, and their activities appear nowhere.
 */
@Injectable()
export class ActivitiesService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly permissions: PermissionService,
    private readonly records: RecordsService,
  ) {}

  /** A section of a record's timeline; an account's includes its contacts' activities. */
  async ofRecord(
    objectApiName: string,
    id: string,
    query: Record<string, unknown>,
  ): Promise<ActivityListResponse> {
    const locale = typeof query.locale === 'string' ? query.locale : undefined;
    const { scope, record } = await this.records.open(objectApiName, id, 'read', locale);
    if (!scope.object.allow_activities) throw new AppError(404, 'NOT_FOUND');
    if (!isSection(query.section)) {
      throw new AppError(400, 'VALIDATION_FAILED', {}, [
        { path: 'section', code: 'FIELD_INVALID' },
      ]);
    }
    const { limit, after } = parsePaging(
      query,
      ACTIVITY_LIST_LIMITS,
      z.string().regex(TIMELINE_CURSOR),
    );

    const access = this.access();
    const where = ofRecord(record.id, await this.contactsOfAccount(scope, access));
    const objectIds = await access.readable(await anchorObjectIds(scope.trx, where));
    const { rows, totalCount } = await listTimeline(scope.trx, access.user, objectIds, {
      where,
      section: query.section,
      now: new Date(),
      timeZone: tenantTimeZone(),
      limit: limit + 1,
      after,
    });
    const { page, nextCursor } = pageOf(rows, limit, (r) => `${r.sort_key}|${r.id}`);
    return {
      activities: await this.summaries(access, page, scope.locale),
      nextCursor,
      totalCount,
    };
  }

  /** 自分の ToDo: the caller's open ToDos. */
  async myTasks(locale: string | undefined): Promise<MyTasksResponse> {
    const access = this.access();
    const trx = this.tenantDb.trx();
    const where = openTasksOf(access.user.userId);
    const objectIds = await access.readable(await anchorObjectIds(trx, where));
    const { rows, totalCount } = await listOpenTasks(trx, access.user, objectIds, MY_TASKS_LIMIT);
    const tasks = await this.summaries(access, rows, await this.locale(locale));
    return { today: tenantToday(), tasks: tasks as TaskSummary[], totalCount };
  }

  /** Objects the caller can choose a 関連先 from. */
  async relatedObjects(): Promise<ActivityRelatedObject[]> {
    const objects = await this.tenantDb
      .trx()
      .selectFrom('object_definitions')
      .selectAll()
      .where('allow_activities', '=', true)
      .orderBy('is_custom')
      .orderBy('created_at')
      .orderBy('api_name')
      .execute();
    const result: ActivityRelatedObject[] = [];
    for (const o of objects) {
      if (!(await this.records.isReadable(o))) continue;
      result.push({ apiName: o.api_name, labelJa: o.label_ja, labelEn: o.label_en });
    }
    return result;
  }

  async get(id: string, locale?: string): Promise<ActivitySummary> {
    const access = this.access();
    return this.summary(access, await this.visible(access, id), locale);
  }

  async create(input: ActivityInput, locale?: string): Promise<ActivitySummary> {
    const access = this.access();
    if (!(await access.canEditActivities())) throw new AppError(403, 'ACTIVITY_EDIT_DENIED');
    const { tenantId, userId } = this.tenantDb.auth();
    const assigneeId = input.assigneeId ?? userId;
    await this.check(access, { ...input, assigneeId }, null);
    const row = await this.tenantDb
      .trx()
      .insertInto('activities')
      .values({
        tenant_id: tenantId,
        kind: input.kind,
        ...columns({ ...input, assigneeId }, null),
        created_by: userId,
        updated_by: userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return this.reload(access, row.id, locale);
  }

  /** Changes only what is sent; the result must be a valid activity of the same kind. */
  async update(
    id: string,
    input: Record<string, unknown>,
    locale?: string,
  ): Promise<ActivitySummary> {
    const access = this.access();
    const row = await this.visible(access, id, true);
    if (!(await this.canEdit(access, row))) throw new AppError(403, 'ACTIVITY_EDIT_DENIED');
    if ('kind' in input && input.kind !== row.kind) {
      throw new AppError(400, 'VALIDATION_FAILED', {}, [
        { path: 'kind', code: 'FIELD_NOT_EDITABLE' },
      ]);
    }
    const merged = { ...current(row), ...input };
    const parsed = activitySchemaOf[row.kind].safeParse(merged);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_FAILED', {}, toFieldErrors(parsed.error.issues, merged));
    }
    const next = { ...parsed.data, assigneeId: parsed.data.assigneeId ?? row.assignee_id };
    await this.check(access, next, row);
    await this.tenantDb
      .trx()
      .updateTable('activities')
      .set({ ...columns(next, row), updated_by: access.user.userId })
      .where('id', '=', row.id)
      .execute();
    return this.reload(access, row.id, locale);
  }

  /** Completes or reopens a ToDo (reopened = 未着手). */
  async setCompleted(id: string, completed: boolean, locale?: string): Promise<ActivitySummary> {
    const access = this.access();
    const row = await this.visible(access, id, true);
    if (row.kind !== 'task') throw new AppError(404, 'NOT_FOUND');
    if (row.assignee_id !== access.user.userId && !(await this.canEdit(access, row))) {
      throw new AppError(403, 'ACTIVITY_EDIT_DENIED');
    }
    if ((row.status === 'completed') !== completed) {
      await this.tenantDb
        .trx()
        .updateTable('activities')
        .set({
          status: completed ? 'completed' : 'not_started',
          completed_at: completed ? new Date() : null,
          updated_by: access.user.userId,
        })
        .where('id', '=', row.id)
        .execute();
    }
    return this.reload(access, row.id, locale);
  }

  async remove(id: string): Promise<void> {
    const access = this.access();
    const row = await this.visible(access, id, true);
    if (!(await this.canEdit(access, row))) throw new AppError(403, 'ACTIVITY_EDIT_DENIED');
    await this.tenantDb.trx().deleteFrom('activities').where('id', '=', row.id).execute();
  }

  // --- access -----------------------------------------------------------------------------

  private access(user = this.tenantDb.auth() as ActivityAccess['user']): ActivityAccess {
    return new ActivityAccess(this.tenantDb.trx(), user, this.permissions, this.records);
  }

  /** The activity, or 404 when the caller may not see it. */
  private async visible(access: ActivityAccess, id: string, lock = false): Promise<ActivityRow> {
    const row = await findActivity(this.tenantDb.trx(), id, lock);
    if (!row || !(await this.canSee(access, row))) throw new AppError(404, 'NOT_FOUND');
    return row;
  }

  private async canSee(access: ActivityAccess, row: ActivityRow): Promise<boolean> {
    const record = anchor(row);
    if (record) return !record.deleted && (await access.canRead(record.objectId));
    return isOwn(access, row);
  }

  private async canEdit(access: ActivityAccess, row: ActivityRow): Promise<boolean> {
    if (!(await access.canEditActivities())) return false;
    if (isOwn(access, row)) return true;
    const record = anchor(row);
    return record !== null && (await access.canEditRecords(record.objectId));
  }

  /**
   * The contacts whose activities an account shows: none when the caller may
   * not read contacts or does not see the field Contact.Account.
   */
  private async contactsOfAccount(
    scope: ObjectScope,
    access: ActivityAccess,
  ): Promise<{ contactObjectId: string; accountField: string } | null> {
    if (scope.object.is_custom || scope.object.api_name !== 'Account') return null;
    const field = await scope.trx
      .selectFrom('field_definitions as f')
      .innerJoin('object_definitions as o', 'o.id', 'f.object_id')
      .select(['f.id', 'f.api_name', 'o.id as object_id'])
      .where('o.api_name', '=', 'Contact')
      .where('o.is_custom', '=', false)
      .where('f.api_name', '=', 'Account')
      .where('f.is_custom', '=', false)
      .executeTakeFirst();
    if (!field || !(await access.canRead(field.object_id))) return null;
    const fields = await this.permissions.fieldAccess(field.object_id);
    if (!fields.get(field.id)?.visible) return null;
    return { contactObjectId: field.object_id, accountField: field.api_name };
  }

  /**
   * Checks the records and the assignee of a new or changed activity; what
   * did not change is not checked again (e.g. an assignee deactivated later).
   */
  private async check(
    access: ActivityAccess,
    next: ActivityInput & { assigneeId: string },
    row: ActivityRow | null,
  ): Promise<void> {
    const trx = this.tenantDb.trx();
    const errors: FieldError[] = [];
    const newRelated = next.relatedId !== (row?.related_id ?? null) ? next.relatedId : null;
    const newWho = next.whoId !== (row?.who_id ?? null) ? next.whoId : null;
    const ids = [...new Set([next.relatedId, next.whoId].filter((id) => id !== null))];
    // FOR KEY SHARE: a delete of these records under way is waited for (like lookups).
    const found = ids.length
      ? await trx
          .selectFrom('records')
          .select(['id', 'object_id'])
          .where('id', 'in', ids)
          .where('is_deleted', '=', false)
          .orderBy('id')
          .forKeyShare()
          .execute()
      : [];
    const objectOf = (id: string | null) => found.find((r) => r.id === id)?.object_id ?? null;

    if (newRelated !== null) {
      const objectId = objectOf(newRelated);
      if (objectId === null || !(await access.canRead(objectId))) {
        errors.push({ path: 'relatedId', code: 'FIELD_INVALID_REFERENCE' });
      }
    }
    if (newWho !== null) {
      const objectId = objectOf(newWho);
      const object = objectId === null ? undefined : await access.object(objectId);
      const isPerson =
        object !== undefined &&
        !object.is_custom &&
        (ACTIVITY_WHO_OBJECTS as readonly string[]).includes(object.api_name);
      if (!isPerson || !(await access.canRead(object.id))) {
        errors.push({ path: 'whoId', code: 'FIELD_INVALID_REFERENCE' });
      }
    }

    const newAssignee = next.assigneeId !== row?.assignee_id;
    const oldAnchor = row ? (row.related_id ?? row.who_id) : null;
    const nextAnchor = next.relatedId ?? next.whoId;
    // Without the first errors only: "no access" would hide the real reason.
    if (errors.length === 0 && (newAssignee || nextAnchor !== oldAnchor)) {
      const assignee = await trx
        .selectFrom('users as u')
        .innerJoin('profiles as p', 'p.id', 'u.profile_id')
        .select(['u.id', 'u.status', 'u.profile_id', 'p.is_admin'])
        .where('u.id', '=', next.assigneeId)
        .executeTakeFirst();
      if (!assignee || (newAssignee && assignee.status !== 'active')) {
        errors.push({ path: 'assigneeId', code: 'FIELD_ASSIGNEE_INACTIVE' });
      } else {
        const objectId = objectOf(nextAnchor);
        const theirs = this.access({
          userId: assignee.id,
          profileId: assignee.profile_id,
          isAdmin: assignee.is_admin,
        });
        if (objectId !== null && !(await theirs.canRead(objectId))) {
          errors.push({ path: 'assigneeId', code: 'FIELD_ASSIGNEE_NO_ACCESS' });
        }
      }
    }
    if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);
  }

  // --- responses --------------------------------------------------------------------------

  private async locale(requested: string | undefined): Promise<RecordLocale> {
    if (requested === 'ja' || requested === 'en') return requested;
    const user = await this.tenantDb
      .trx()
      .selectFrom('users')
      .select('locale')
      .where('id', '=', this.tenantDb.auth().userId)
      .executeTakeFirst();
    return user?.locale ?? 'ja';
  }

  /** The saved activity, also when the change made it invisible to the caller. */
  private async reload(access: ActivityAccess, id: string, locale?: string) {
    return this.summary(access, (await findActivity(this.tenantDb.trx(), id))!, locale);
  }

  private async summary(access: ActivityAccess, row: ActivityRow, locale?: string) {
    return (await this.summaries(access, [row], await this.locale(locale)))[0]!;
  }

  private async summaries(
    access: ActivityAccess,
    rows: ActivityRow[],
    locale: RecordLocale,
  ): Promise<ActivitySummary[]> {
    const userRef = await loadUserRefs(
      this.tenantDb.trx(),
      rows.flatMap((r) => [r.assignee_id, r.created_by]),
      locale,
    );
    const today = tenantToday();
    const result: ActivitySummary[] = [];
    for (const row of rows) {
      const canEdit = await this.canEdit(access, row);
      const base = {
        id: row.id,
        subject: row.subject,
        description: row.description,
        related: await recordRef(access, 'related', row),
        who: await recordRef(access, 'who', row),
        assignee: userRef(row.assignee_id),
        createdBy: userRef(row.created_by),
        createdAt: row.created_at.toISOString(),
        canEdit,
      };
      if (row.kind === 'task') {
        result.push({
          ...base,
          kind: 'task',
          canComplete: canEdit || row.assignee_id === access.user.userId,
          dueDate: row.due_date,
          status: row.status!,
          priority: row.priority!,
          completedAt: row.completed_at?.toISOString() ?? null,
          overdue: row.status !== 'completed' && taskDueGroup(row.due_date, today) === 'overdue',
        });
      } else {
        result.push({ ...base, kind: 'event', canComplete: false, ...times(row) });
      }
    }
    return result;
  }
}

const isSection = (value: unknown): value is ActivitySection =>
  (ACTIVITY_SECTIONS as readonly unknown[]).includes(value);

/** The record whose access decides about the activity: 関連先, else 名前. */
function anchor(row: ActivityRow): { objectId: string; deleted: boolean } | null {
  if (row.related_id) return { objectId: row.related_object_id!, deleted: row.related_deleted! };
  if (row.who_id) return { objectId: row.who_object_id!, deleted: row.who_deleted! };
  return null;
}

const isOwn = ({ user }: ActivityAccess, row: ActivityRow): boolean =>
  user.isAdmin || row.assignee_id === user.userId || row.created_by === user.userId;

/** null when there is none, it was deleted or the caller may not read it. */
async function recordRef(
  access: ActivityAccess,
  which: 'related' | 'who',
  row: ActivityRow,
): Promise<ActivityRecordRef | null> {
  const id = row[`${which}_id`];
  const objectId = row[`${which}_object_id`];
  if (!id || !objectId || row[`${which}_deleted`] || !(await access.canRead(objectId))) return null;
  const object = (await access.object(objectId))!;
  return {
    id,
    name: row[`${which}_name`]!,
    objectApiName: object.api_name,
    objectLabelJa: object.label_ja,
    objectLabelEn: object.label_en,
  };
}

function times(row: ActivityRow) {
  return {
    allDay: row.all_day!,
    start: row.all_day ? row.start_date! : row.start_at!.toISOString(),
    end: row.all_day ? row.end_date! : row.end_at!.toISOString(),
    location: row.location!,
  };
}

/** The stored activity as a request body (the base of a PATCH). */
function current(row: ActivityRow): Record<string, unknown> {
  const base = {
    kind: row.kind,
    subject: row.subject,
    description: row.description,
    assigneeId: row.assignee_id,
    relatedId: row.related_id,
    whoId: row.who_id,
  };
  return row.kind === 'task'
    ? { ...base, dueDate: row.due_date, status: row.status, priority: row.priority }
    : { ...base, ...times(row) };
}

/** Table columns of a checked activity; `row` is the stored one (keeps completed_at). */
function columns(input: ActivityInput & { assigneeId: string }, row: ActivityRow | null) {
  const base = {
    subject: input.subject,
    description: input.description,
    related_id: input.relatedId,
    who_id: input.whoId,
    assignee_id: input.assigneeId,
  };
  if (input.kind === 'task') {
    return {
      ...base,
      due_date: input.dueDate,
      status: input.status,
      priority: input.priority,
      completed_at: input.status === 'completed' ? (row?.completed_at ?? new Date()) : null,
    };
  }
  return {
    ...base,
    all_day: input.allDay,
    start_at: input.allDay ? null : input.start,
    end_at: input.allDay ? null : input.end,
    start_date: input.allDay ? input.start : null,
    end_date: input.allDay ? input.end : null,
    location: input.location,
  };
}
