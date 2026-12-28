'use client';

import {
  ACTIVITY_LIMITS,
  type ActivitySummary,
  type MyTasksResponse,
  type TaskSummary,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { useCurrentUser } from '@/components/current-user';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import { buttonClass, cardClass, inputClass } from '@/components/setup/styles';
import { groupTasks } from '@/lib/activities';
import { type ApiFailure, apiRequest } from '@/lib/api-error';
import { type ActivityAction, ActivityDialogs } from './activity-dialogs';
import { ActivityItem } from './activity-item';

/**
 * Home: 自分の ToDo by due date. A completed one stays, struck through, until
 * the list is loaded again, so a wrong click can be undone.
 */
export function MyTasks({ initial }: { initial: MyTasksResponse }) {
  const t = useTranslations('Activities');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const me = useCurrentUser();
  const [data, setData] = useState(initial);
  const [status, setStatus] = useState<Status | null>(null);
  const [action, setAction] = useState<ActivityAction | null>(null);
  const [subject, setSubject] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [adding, setAdding] = useState(false);
  const open = data.tasks.filter((task) => task.status !== 'completed').length;
  const completed = data.tasks.length - open;
  const notShown = data.totalCount - data.tasks.length;

  function showError(error: ApiFailure) {
    setStatus({
      kind: 'error',
      text:
        error.code === 'NETWORK'
          ? tCommon('networkError')
          : (Object.values(error.fieldErrors)[0] ?? error.message ?? tCommon('unknownError')),
    });
  }

  async function changed(text: string) {
    setAction(null);
    setStatus({ kind: 'success', text });
    const result = await apiRequest<MyTasksResponse>(
      'GET',
      `/activities/my-tasks?locale=${encodeURIComponent(locale)}`,
      { locale },
    );
    if (result.ok) setData(result.data);
    else showError(result.error);
  }

  function onCompleted(task: TaskSummary) {
    setStatus({
      kind: 'success',
      text: t(task.status === 'completed' ? 'completed' : 'reopened', { subject: task.subject }),
    });
    setData((d) => ({ ...d, tasks: d.tasks.map((x) => (x.id === task.id ? task : x)) }));
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (adding || subject.trim() === '') return;
    setAdding(true);
    const result = await apiRequest<ActivitySummary>('POST', '/activities', {
      locale,
      body: { kind: 'task', subject: subject.trim(), dueDate: dueDate || null },
    });
    setAdding(false);
    if (!result.ok) return showError(result.error);
    setSubject('');
    setDueDate('');
    await changed(t('created', { subject: result.data.subject }));
  }

  return (
    <section
      className={`${cardClass} flex flex-col gap-3 px-5 py-4`}
      aria-labelledby="my-tasks-heading"
      data-testid="my-tasks"
    >
      <h2 id="my-tasks-heading" className="m-0 text-base font-bold">
        {t('myTasks', { count: data.totalCount - completed })}
      </h2>
      <StatusMessage status={status} testId="my-tasks-status" />
      {me?.editActivities && (
        <form onSubmit={(e) => void add(e)} className="flex flex-wrap gap-2">
          <input
            type="text"
            className={`${inputClass} min-w-40 flex-1`}
            value={subject}
            maxLength={ACTIVITY_LIMITS.subjectMaxLength}
            placeholder={t('newTaskPlaceholder')}
            aria-label={t('subject')}
            onChange={(e) => setSubject(e.target.value)}
          />
          <input
            type="date"
            max="9999-12-31"
            className={`${inputClass} !w-40`}
            value={dueDate}
            aria-label={t('dueDate')}
            onChange={(e) => setDueDate(e.target.value)}
          />
          <button
            type="submit"
            className={`${buttonClass} h-[38px]`}
            disabled={adding || subject.trim() === ''}
          >
            {adding ? t('adding') : t('add')}
          </button>
        </form>
      )}
      {data.tasks.length === 0 && <p className="m-0 text-[13px] text-[#5C5C5C]">{t('noTasks')}</p>}
      {groupTasks(data.tasks, data.today).map(({ group, tasks }) => (
        <div key={group} data-testid={`my-tasks-${group}`}>
          <h3
            className={`m-0 text-[13px] font-semibold ${group === 'overdue' ? 'text-[#BA0517]' : 'text-[#3E3E3C]'}`}
          >
            {t(`groups.${group}`)}
          </h3>
          <ul className="m-0 list-none p-0">
            {tasks.map((task) => (
              <ActivityItem
                key={task.id}
                activity={task}
                onEdit={() => setAction({ type: 'edit', activity: task })}
                onDelete={() => setAction({ type: 'delete', activity: task })}
                onCompleted={onCompleted}
                onError={showError}
              />
            ))}
          </ul>
        </div>
      ))}
      {notShown > 0 && (
        <p className="m-0 text-[13px] text-[#5C5C5C]">{t('moreTasks', { count: notShown })}</p>
      )}
      <ActivityDialogs
        action={action}
        onClose={() => setAction(null)}
        onSaved={(a) => void changed(t('saved', { subject: a.subject }))}
        onDeleted={(a) => void changed(t('deleted', { subject: a.subject }))}
      />
    </section>
  );
}
