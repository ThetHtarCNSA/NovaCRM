import { z } from 'zod';
import { normalizeDate, normalizeDateTime, type RecordUserRef } from './records';

/**
 * Activities (Milestone 6-D): ToDos (kind `task`) and 行動 (kind `event`) of
 * records whose object has "Allow Activities" on.
 *
 * An activity belongs to its 関連先 (`related`, any record) or, without one,
 * to its 名前 (`who`, a Contact or Lead): read access to that record shows
 * the activity. With neither it is private: its assignee, its creator and
 * admins only.
 */

export const ACTIVITY_KINDS = ['task', 'event'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const TASK_STATUSES = ['not_started', 'in_progress', 'completed'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['high', 'normal', 'low'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** Standard objects a 名前 (who) can be. */
export const ACTIVITY_WHO_OBJECTS = ['Contact', 'Lead'] as const;

export const ACTIVITY_LIMITS = {
  /** Same as Salesforce. */
  subjectMaxLength: 255,
  locationMaxLength: 255,
  descriptionMaxLength: 32_000,
} as const;

/** GET …/activities: page size. */
export const ACTIVITY_LIST_LIMITS = { defaultPageSize: 10, maxPageSize: 100 } as const;
/** Most open ToDos GET /activities/my-tasks returns (`totalCount` counts all). */
export const MY_TASKS_LIMIT = 100;

/** 今後の活動: open ToDos and events that have not ended. 過去の活動: the rest. */
export const ACTIVITY_SECTIONS = ['upcoming', 'past'] as const;
export type ActivitySection = (typeof ACTIVITY_SECTIONS)[number];

// --- request bodies -----------------------------------------------------------------------

/** PostgreSQL text cannot hold NUL characters. */
const noNul = (value: string) => !value.includes('\0');

const common = {
  subject: z.string().trim().min(1).max(ACTIVITY_LIMITS.subjectMaxLength).refine(noNul),
  description: z
    .string()
    .max(ACTIVITY_LIMITS.descriptionMaxLength)
    .refine(noNul)
    .optional()
    .default(''),
  /** Default: the caller. */
  assigneeId: z.uuid().optional(),
  relatedId: z.uuid().nullable().optional().default(null),
  whoId: z.uuid().nullable().optional().default(null),
};

const dateValue = z.string().transform((value, ctx) => {
  const date = normalizeDate(value);
  if (date !== null) return date;
  ctx.addIssue({ code: 'custom', params: { code: 'FIELD_INVALID_DATE' } });
  return z.NEVER;
});

const taskSchema = z.strictObject({
  kind: z.literal('task'),
  ...common,
  dueDate: dateValue.nullable().optional().default(null),
  status: z.enum(TASK_STATUSES).optional().default('not_started'),
  priority: z.enum(TASK_PRIORITIES).optional().default('normal'),
});

/**
 * All-day events have dates only ("YYYY-MM-DD", the end day is included);
 * others have instants (ISO 8601 with an offset) and must end after they start.
 */
const eventSchema = z
  .strictObject({
    kind: z.literal('event'),
    ...common,
    allDay: z.boolean().optional().default(false),
    start: z.string().min(1),
    end: z.string().min(1),
    location: z
      .string()
      .trim()
      .max(ACTIVITY_LIMITS.locationMaxLength)
      .refine(noNul)
      .optional()
      .default(''),
  })
  .transform((event, ctx) => {
    const normalize = event.allDay ? normalizeDate : normalizeDateTime;
    const start = normalize(event.start);
    const end = normalize(event.end);
    const issue = (path: 'start' | 'end', code: string) =>
      ctx.addIssue({ code: 'custom', path: [path], params: { code } });
    const invalid = event.allDay ? 'FIELD_INVALID_DATE' : 'FIELD_INVALID_DATETIME';
    if (start === null) issue('start', invalid);
    if (end === null) issue('end', invalid);
    if (start === null || end === null) return z.NEVER;
    // Both have one fixed format, so the texts sort like the times.
    if (event.allDay ? end < start : end <= start) {
      issue('end', event.allDay ? 'FIELD_END_DATE_BEFORE_START' : 'FIELD_END_NOT_AFTER_START');
      return z.NEVER;
    }
    return { ...event, start, end };
  });

/** Body of POST /activities; also checks the result of a PATCH. */
export const activitySchema = z.discriminatedUnion('kind', [taskSchema, eventSchema]);
export const activitySchemaOf = { task: taskSchema, event: eventSchema } as const;

export type TaskInput = z.output<typeof taskSchema>;
export type EventInput = z.output<typeof eventSchema>;
export type ActivityInput = TaskInput | EventInput;
export type CreateActivityRequest = z.input<typeof activitySchema>;

/** Body of PUT /activities/:id/completed. */
export const completeTaskSchema = z.strictObject({ completed: z.boolean() });
export type CompleteTaskInput = z.output<typeof completeTaskSchema>;

// --- responses ----------------------------------------------------------------------------

export interface ActivityRecordRef {
  id: string;
  name: string;
  objectApiName: string;
  objectLabelJa: string;
  objectLabelEn: string;
}

interface ActivityBase {
  id: string;
  subject: string;
  description: string;
  related: ActivityRecordRef | null;
  /** null also when the caller may not read that record. */
  who: ActivityRecordRef | null;
  assignee: RecordUserRef;
  createdBy: RecordUserRef;
  createdAt: string;
  /** The caller may change and delete it. */
  canEdit: boolean;
  /** The caller may complete / reopen it (its assignee always may; events: false). */
  canComplete: boolean;
}

export interface TaskSummary extends ActivityBase {
  kind: 'task';
  /** "YYYY-MM-DD" */
  dueDate: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  completedAt: string | null;
  /** Open and due before today (the tenant's day). */
  overdue: boolean;
}

export interface EventSummary extends ActivityBase {
  kind: 'event';
  allDay: boolean;
  /** "YYYY-MM-DD" when all day, else ISO UTC. */
  start: string;
  end: string;
  location: string;
}

export type ActivitySummary = TaskSummary | EventSummary;

/** GET /records/:object/:id/activities?section=upcoming|past */
export interface ActivityListResponse {
  activities: ActivitySummary[];
  nextCursor: string | null;
  totalCount: number;
}

/** GET /activities/my-tasks: the caller's open ToDos, earliest due date first. */
export interface MyTasksResponse {
  /** The tenant's date the groups are based on. */
  today: string;
  tasks: TaskSummary[];
  totalCount: number;
}

/** GET /activities/related-objects: objects a 関連先 can be, for the caller. */
export interface ActivityRelatedObject {
  apiName: string;
  labelJa: string;
  labelEn: string;
}

// --- 自分の ToDo ---------------------------------------------------------------------------

export const TASK_DUE_GROUPS = ['overdue', 'today', 'upcoming', 'noDate'] as const;
export type TaskDueGroup = (typeof TASK_DUE_GROUPS)[number];

/** Where an open ToDo is listed; dates are "YYYY-MM-DD". */
export function taskDueGroup(dueDate: string | null, today: string): TaskDueGroup {
  if (dueDate === null) return 'noDate';
  if (dueDate < today) return 'overdue';
  return dueDate === today ? 'today' : 'upcoming';
}
