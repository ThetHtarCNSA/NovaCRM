import type { EventSummary, TaskSummary } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  activityBody,
  activityValues,
  changedActivityBody,
  formatDay,
  groupTasks,
  newActivityValues,
  setStart,
  toggleAllDay,
} from '../lib/activities';

const user = { id: 'u1', name: '山田', isActive: true };
const base = {
  id: 'a1',
  subject: '件名',
  description: '',
  related: {
    id: 'r1',
    name: 'さくら商事',
    objectApiName: 'Account',
    objectLabelJa: '取引先',
    objectLabelEn: 'Account',
  },
  who: null,
  assignee: user,
  createdBy: user,
  createdAt: '2026-12-01T00:00:00.000Z',
  canEdit: true,
  canComplete: true,
};
const task = (more: Partial<TaskSummary> = {}): TaskSummary => ({
  ...base,
  kind: 'task',
  dueDate: '2026-12-28',
  status: 'not_started',
  priority: 'normal',
  completedAt: null,
  overdue: false,
  ...more,
});
const event = (more: Partial<EventSummary> = {}): EventSummary => ({
  ...base,
  kind: 'event',
  allDay: false,
  start: '2027-01-10T00:00:00.000Z',
  end: '2027-01-10T01:00:00.000Z',
  location: '本社',
  ...more,
});

describe('activity form', () => {
  it('sends times with the Tokyo offset and all-day events as dates', () => {
    const values = activityValues(event());
    expect(values).toMatchObject({ start: '2027-01-10T09:00', end: '2027-01-10T10:00' });
    expect(activityBody('event', values)).toMatchObject({
      start: '2027-01-10T09:00:00+09:00',
      end: '2027-01-10T10:00:00+09:00',
      relatedId: 'r1',
      whoId: null,
      assigneeId: 'u1',
    });
    const allDay = toggleAllDay(values, true);
    expect(activityBody('event', allDay)).toMatchObject({
      allDay: true,
      start: '2027-01-10',
      end: '2027-01-10',
    });
    expect(toggleAllDay(allDay, false)).toMatchObject({
      start: '2027-01-10T09:00',
      end: '2027-01-10T10:00',
    });
  });

  it('a change sends only what changed; the times go together', () => {
    const before = activityValues(task());
    expect(changedActivityBody('task', before, before)).toEqual({});
    expect(changedActivityBody('task', before, { ...before, dueDate: '' })).toEqual({
      dueDate: null,
    });
    const times = activityValues(event());
    expect(changedActivityBody('event', times, { ...times, end: '2027-01-10T11:00' })).toEqual({
      allDay: false,
      start: '2027-01-10T09:00:00+09:00',
      end: '2027-01-10T11:00:00+09:00',
    });
  });

  it('moves an end that is not after the new start', () => {
    const values = newActivityValues(user);
    expect(setStart(values, '2027-01-10T23:30').end).toBe('2027-01-11T00:30');
    expect(setStart({ ...values, end: '2027-01-12T09:00' }, '2027-01-10T09:00').end).toBe(
      '2027-01-12T09:00',
    );
    const allDay = { ...values, allDay: true, end: '2027-01-09' };
    expect(setStart(allDay, '2027-01-10').end).toBe('2027-01-10');
  });
});

describe('自分の ToDo', () => {
  it('groups by due date and leaves out empty groups', () => {
    const groups = groupTasks(
      [
        task({ id: '1', dueDate: '2026-12-27' }),
        task({ id: '2' }),
        task({ id: '3', dueDate: null }),
      ],
      '2026-12-28',
    );
    expect(groups.map((g) => [g.group, g.tasks.map((t) => t.id)])).toEqual([
      ['overdue', ['1']],
      ['today', ['2']],
      ['noDate', ['3']],
    ]);
  });

  it('shows the calendar date as it is', () => {
    expect(formatDay('2026-12-28', 'ja')).toBe('2026年12月28日(月)');
    expect(formatDay('2026-12-28', 'en')).toBe('Mon, Dec 28, 2026');
  });
});
