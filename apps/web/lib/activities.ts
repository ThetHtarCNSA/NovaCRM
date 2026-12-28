import {
  type ActivityKind,
  type ActivityRecordRef,
  type ActivitySection,
  type ActivitySummary,
  TASK_DUE_GROUPS,
  type TaskDueGroup,
  taskDueGroup,
  type TaskPriority,
  type TaskStatus,
  type TaskSummary,
} from '@novacrm/shared';
import { recordApiPath } from './record-extras';
import { type LookupFormValue, tokyoInputToIso, utcToTokyoInput } from './record-form';

/*
 * ToDos and events (Milestone 6-D): form values ↔ API bodies and dates,
 * without React for unit tests. The API checks the values.
 */

export function activitiesPath(
  objectApiName: string,
  id: string,
  section: ActivitySection,
  locale: string,
  cursor?: string,
): string {
  const params = new URLSearchParams({ section, locale });
  if (cursor) params.set('cursor', cursor);
  return `${recordApiPath(objectApiName, id)}/activities?${params}`;
}

/** A chosen 関連先 / 名前: the object picked first, then its record. */
export interface RecordChoice {
  /** '' = none. */
  objectApiName: string;
  record: LookupFormValue | null;
}

export interface ActivityFormValues {
  subject: string;
  description: string;
  assignee: LookupFormValue | null;
  related: RecordChoice;
  who: RecordChoice;
  dueDate: string;
  status: TaskStatus;
  priority: TaskPriority;
  allDay: boolean;
  /** Date ("YYYY-MM-DD") when all day, else a datetime-local value. */
  start: string;
  end: string;
  location: string;
}

export const NO_RECORD: RecordChoice = { objectApiName: '', record: null };

export function newActivityValues(
  assignee: LookupFormValue | null,
  preset: { related?: RecordChoice; who?: RecordChoice } = {},
): ActivityFormValues {
  return {
    subject: '',
    description: '',
    assignee,
    related: preset.related ?? NO_RECORD,
    who: preset.who ?? NO_RECORD,
    dueDate: '',
    status: 'not_started',
    priority: 'normal',
    allDay: false,
    start: '',
    end: '',
    location: '',
  };
}

const choice = (ref: ActivityRecordRef | null): RecordChoice =>
  ref ? { objectApiName: ref.objectApiName, record: { id: ref.id, name: ref.name } } : NO_RECORD;

export function activityValues(a: ActivitySummary): ActivityFormValues {
  const base = {
    ...newActivityValues(a.assignee, { related: choice(a.related), who: choice(a.who) }),
    subject: a.subject,
    description: a.description,
  };
  if (a.kind === 'task') {
    return { ...base, dueDate: a.dueDate ?? '', status: a.status, priority: a.priority };
  }
  return {
    ...base,
    allDay: a.allDay,
    start: a.allDay ? a.start : utcToTokyoInput(a.start),
    end: a.allDay ? a.end : utcToTokyoInput(a.end),
    location: a.location,
  };
}

/** Body of POST /activities. */
export function activityBody(
  kind: ActivityKind,
  v: ActivityFormValues,
): Record<string, unknown> & { kind: ActivityKind } {
  const base = {
    kind,
    subject: v.subject.trim(),
    description: v.description,
    assigneeId: v.assignee?.id,
    relatedId: v.related.record?.id ?? null,
    whoId: v.who.record?.id ?? null,
  };
  if (kind === 'task') {
    return { ...base, dueDate: v.dueDate || null, status: v.status, priority: v.priority };
  }
  const time = (value: string) => (v.allDay ? value : tokyoInputToIso(value));
  return {
    ...base,
    allDay: v.allDay,
    start: time(v.start),
    end: time(v.end),
    location: v.location.trim(),
  };
}

/**
 * Body of PATCH: only what changed, so a 名前 the user may not see (shown as
 * none) is kept. The times of an event always go together.
 */
export function changedActivityBody(
  kind: ActivityKind,
  before: ActivityFormValues,
  after: ActivityFormValues,
): Record<string, unknown> {
  const old = activityBody(kind, before);
  const next = activityBody(kind, after);
  const changed = Object.fromEntries(Object.entries(next).filter(([key, v]) => old[key] !== v));
  if ('allDay' in changed || 'start' in changed || 'end' in changed) {
    return { ...changed, allDay: next.allDay, start: next.start, end: next.end };
  }
  return changed;
}

/** Switches 終日: dates keep their day; times start at 9:00 and 10:00. */
export function toggleAllDay(v: ActivityFormValues, allDay: boolean): ActivityFormValues {
  if (allDay === v.allDay) return v;
  if (allDay) return { ...v, allDay, start: v.start.slice(0, 10), end: v.end.slice(0, 10) };
  return {
    ...v,
    allDay,
    start: v.start && `${v.start}T09:00`,
    end: v.end && `${v.end}T10:00`,
  };
}

/** Sets the start and moves an end that is blank or no longer after it (1 hour / the same day). */
export function setStart(v: ActivityFormValues, start: string): ActivityFormValues {
  if (start === '') return { ...v, start };
  if (v.allDay) return { ...v, start, end: v.end < start ? start : v.end };
  if (v.end > start) return { ...v, start };
  const ms = Date.parse(`${start}Z`);
  if (Number.isNaN(ms)) return { ...v, start };
  return { ...v, start, end: new Date(ms + 3_600_000).toISOString().slice(0, 16) };
}

/** "YYYY-MM-DD" in the UI language with the weekday (a calendar date: no time zone). */
export function formatDay(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'ja-JP', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** 自分の ToDo by due date; empty groups are left out. */
export function groupTasks(
  tasks: readonly TaskSummary[],
  today: string,
): { group: TaskDueGroup; tasks: TaskSummary[] }[] {
  return TASK_DUE_GROUPS.map((group) => ({
    group,
    tasks: tasks.filter((t) => taskDueGroup(t.dueDate, today) === group),
  })).filter((g) => g.tasks.length > 0);
}
