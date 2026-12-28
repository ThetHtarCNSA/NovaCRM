'use client';

import {
  type ActivityRecordRef,
  type ActivitySummary,
  type EventSummary,
  type TaskSummary,
  userRefDisplay,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { smallButtonClass } from '@/components/setup/styles';
import { Link } from '@/i18n/navigation';
import { formatDay } from '@/lib/activities';
import { type ApiFailure, apiRequest } from '@/lib/api-error';
import { formatDateTime } from '@/lib/record-extras';

type Props = {
  activity: ActivitySummary;
  onEdit: () => void;
  onDelete: () => void;
  /** After the checkbox: the ToDo as saved. */
  onCompleted: (task: TaskSummary) => void;
  onError: (error: ApiFailure) => void;
  /** The record whose page this is: not linked again. */
  currentRecordId?: string;
};

/** One ToDo (with its 完了 checkbox) or event: record timelines and 自分の ToDo. */
export function ActivityItem({
  activity,
  onEdit,
  onDelete,
  onCompleted,
  onError,
  currentRecordId,
}: Props) {
  const t = useTranslations('Activities');
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  const { subject } = activity;
  const done = activity.kind === 'task' && activity.status === 'completed';

  async function toggle(completed: boolean) {
    setPending(true);
    const result = await apiRequest<TaskSummary>(
      'PUT',
      `/activities/${activity.id}/completed?locale=${encodeURIComponent(locale)}`,
      { locale, body: { completed } },
    );
    setPending(false);
    if (result.ok) onCompleted(result.data);
    else onError(result.error);
  }

  const eventTime = (e: EventSummary) => {
    const format = e.allDay ? formatDay : formatDateTime;
    const start = format(e.start, locale);
    const text =
      e.allDay && e.start === e.end ? start : t('range', { start, end: format(e.end, locale) });
    return e.allDay ? t('allDayMark', { range: text }) : text;
  };
  const taskTime = (task: TaskSummary) => {
    if (task.completedAt) return t('completedAt', { at: formatDateTime(task.completedAt, locale) });
    return task.dueDate && t('due', { date: formatDay(task.dueDate, locale) });
  };
  const time = activity.kind === 'task' ? taskTime(activity) : eventTime(activity);
  const overdue = activity.kind === 'task' && activity.overdue;
  const records = [activity.related, activity.who].filter(
    (r): r is ActivityRecordRef => r !== null && r.id !== currentRecordId,
  );

  return (
    <li
      className="flex items-start gap-2.5 border-b border-[#E5E5E5] py-2 text-[13px]"
      data-testid="activity-item"
      data-kind={activity.kind}
      data-overdue={overdue || undefined}
    >
      {activity.kind === 'task' ? (
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0"
          checked={done}
          disabled={pending || !activity.canComplete}
          aria-label={t(done ? 'reopen' : 'complete', { subject })}
          onChange={(e) => void toggle(e.target.checked)}
        />
      ) : (
        <span
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 rounded-sm border-2 border-t-[5px] border-[#7F5AF0]"
        />
      )}
      <div className="min-w-0 flex-1">
        <div
          className={`break-words font-semibold ${done ? 'text-[#5C5C5C] line-through' : ''}`}
          data-testid="activity-subject"
        >
          {subject}
        </div>
        {time && (
          <div className={overdue ? 'font-semibold text-[#BA0517]' : 'text-[#5C5C5C]'}>
            {time}
            {overdue && ` · ${t('overdue')}`}
          </div>
        )}
        <div className="flex flex-wrap gap-x-2 text-xs text-[#5C5C5C]">
          {activity.kind === 'task' && activity.status === 'in_progress' && (
            <span>{t('statuses.in_progress')}</span>
          )}
          {activity.kind === 'task' && activity.priority === 'high' && !done && (
            <span className="font-semibold text-[#92400E]">{t('highPriority')}</span>
          )}
          {activity.kind === 'event' && activity.location && (
            <span className="break-words">{t('at', { location: activity.location })}</span>
          )}
          <span>{t('assignedTo', { name: userRefDisplay(activity.assignee, locale) })}</span>
          {records.map((r) => (
            <Link
              key={r.id}
              href={`/o/${encodeURIComponent(r.objectApiName)}/${r.id}`}
              className="break-words text-primary hover:underline"
            >
              {r.name}
            </Link>
          ))}
        </div>
        {activity.description && (
          <div className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-words">
            {activity.description}
          </div>
        )}
      </div>
      {activity.canEdit && (
        <div className="flex shrink-0 gap-1">
          <button
            type="button"
            className={smallButtonClass}
            aria-label={t('editFor', { subject })}
            onClick={onEdit}
          >
            {t('edit')}
          </button>
          <button
            type="button"
            className={`${smallButtonClass} text-destructive`}
            aria-label={t('deleteFor', { subject })}
            onClick={onDelete}
          >
            {t('delete')}
          </button>
        </div>
      )}
    </li>
  );
}
