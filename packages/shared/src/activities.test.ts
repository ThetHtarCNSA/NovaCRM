import { describe, expect, it } from 'vitest';
import { activitySchema, taskDueGroup } from './activities';
import { tenantDate, tenantToday } from './tenant-time';

const issues = (input: unknown) => {
  const result = activitySchema.safeParse(input);
  if (result.success) return [];
  return result.error.issues.map((i) => [
    i.path.join('.'),
    (i as { params?: { code?: string } }).params?.code ?? i.code,
  ]);
};

describe('activitySchema: ToDo', () => {
  it('fills the defaults', () => {
    expect(activitySchema.parse({ kind: 'task', subject: '  電話  ' })).toEqual({
      kind: 'task',
      subject: '電話',
      description: '',
      relatedId: null,
      whoId: null,
      dueDate: null,
      status: 'not_started',
      priority: 'normal',
    });
  });

  it('refuses blank or long subjects, bad dates and event fields', () => {
    expect(issues({ kind: 'task', subject: ' ' })).toEqual([['subject', 'too_small']]);
    expect(issues({ kind: 'task', subject: 'x'.repeat(256) })).toEqual([['subject', 'too_big']]);
    expect(issues({ kind: 'task', subject: 'x', dueDate: '2026-02-30' })).toEqual([
      ['dueDate', 'FIELD_INVALID_DATE'],
    ]);
    expect(issues({ kind: 'task', subject: 'x', location: 'y' })).toEqual([
      ['', 'unrecognized_keys'],
    ]);
    expect(issues({ kind: 'call', subject: 'x' })).toHaveLength(1);
  });
});

describe('activitySchema: event', () => {
  const event = (start: string, end: string, allDay = false) => ({
    kind: 'event',
    subject: '訪問',
    start,
    end,
    allDay,
  });

  it('stores instants in UTC and compares them, not their texts', () => {
    expect(
      activitySchema.parse(event('2027-01-10T09:00:00+09:00', '2027-01-10T00:30:00Z')),
    ).toMatchObject({ start: '2027-01-10T00:00:00.000Z', end: '2027-01-10T00:30:00.000Z' });
  });

  it('must end after it starts', () => {
    const at = '2027-01-10T09:00:00+09:00';
    expect(issues(event(at, at))).toEqual([['end', 'FIELD_END_NOT_AFTER_START']]);
    expect(issues(event(at, '2027-01-10T08:59:00+09:00'))).toEqual([
      ['end', 'FIELD_END_NOT_AFTER_START'],
    ]);
  });

  it('all day: dates only, one day is fine', () => {
    expect(activitySchema.parse(event('2027-01-10', '2027-01-10', true))).toMatchObject({
      start: '2027-01-10',
      end: '2027-01-10',
    });
    expect(issues(event('2027-01-10', '2027-01-09', true))).toEqual([
      ['end', 'FIELD_END_DATE_BEFORE_START'],
    ]);
    expect(issues(event('2027-01-10T09:00:00Z', '2027-01-10', true))).toEqual([
      ['start', 'FIELD_INVALID_DATE'],
    ]);
    expect(issues(event('2027-01-10', '2027-01-11'))).toEqual([
      ['start', 'FIELD_INVALID_DATETIME'],
      ['end', 'FIELD_INVALID_DATETIME'],
    ]);
  });
});

describe('today', () => {
  it('changes at midnight in Asia/Tokyo (15:00 UTC)', () => {
    expect(tenantToday(new Date('2026-12-28T14:59:59Z'))).toBe('2026-12-28');
    expect(tenantToday(new Date('2026-12-28T15:00:00Z'))).toBe('2026-12-29');
  });

  it('follows the time zone it is given', () => {
    expect(tenantDate(new Date('2026-12-28T15:00:00Z'), 'UTC')).toBe('2026-12-28');
  });

  it('groups ToDos by due date', () => {
    const today = '2026-12-28';
    expect(taskDueGroup('2026-12-27', today)).toBe('overdue');
    expect(taskDueGroup(today, today)).toBe('today');
    expect(taskDueGroup('2027-01-01', today)).toBe('upcoming');
    expect(taskDueGroup(null, today)).toBe('noDate');
  });
});
