'use client';

import { type ActivityListResponse, type ActivitySection, formatUserName } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react';
import { useCurrentUser } from '@/components/current-user';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import { buttonClass, cardClass } from '@/components/setup/styles';
import { activitiesPath, newActivityValues, type RecordChoice } from '@/lib/activities';
import { type ApiFailure, apiRequest } from '@/lib/api-error';
import { cn } from '@/lib/utils';
import { type ActivityAction, ActivityDialogs } from './activity-dialogs';
import { ActivityForm } from './activity-form';
import { ActivityItem } from './activity-item';

type Props = {
  record: {
    id: string;
    name: string;
    objectApiName: string;
    /** A contact or lead: new activities have it as 名前 instead of 関連先. */
    isPerson: boolean;
  };
  initialUpcoming: ActivityListResponse;
  initialPast: ActivityListResponse;
  /** Content of the メモ tab; null: the object has no notes. */
  notes: ReactNode;
};

type Tab = 'task' | 'event' | 'activity' | 'note';

/**
 * Right panel of the record page: tabs ToDo / 行動 (quick create) and メモ,
 * and the timeline of upcoming and past activities. Without 「活動の編集」 the
 * first two are one tab 「活動」 with the timeline only.
 */
export function ActivityPanel({ record, initialUpcoming, initialPast, notes }: Props) {
  const t = useTranslations('Activities');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const id = useId();
  const me = useCurrentUser();
  const tabs: Tab[] = [
    ...(me?.editActivities ? (['task', 'event'] as const) : (['activity'] as const)),
    ...(notes ? (['note'] as const) : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]!);
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const [lists, setLists] = useState({ upcoming: initialUpcoming, past: initialPast });
  const [status, setStatus] = useState<Status | null>(null);
  const [action, setAction] = useState<ActivityAction | null>(null);
  // A new key empties the quick-create form after it saved.
  const [formKey, setFormKey] = useState(0);

  const self: RecordChoice = {
    objectApiName: record.objectApiName,
    record: { id: record.id, name: record.name },
  };
  const initial = newActivityValues(
    me && { id: me.id, name: formatUserName(me, locale === 'en' ? 'en' : 'ja') },
    record.isPerson ? { who: self } : { related: self },
  );

  function showError(error: ApiFailure) {
    setStatus({
      kind: 'error',
      text:
        error.code === 'NETWORK'
          ? tCommon('networkError')
          : (error.message ?? tCommon('unknownError')),
    });
  }

  const fetchPage = (section: ActivitySection, cursor?: string) =>
    apiRequest<ActivityListResponse>(
      'GET',
      activitiesPath(record.objectApiName, record.id, section, locale, cursor),
      { locale },
    );

  /** Both sections from the server: a change can move an activity between them. */
  async function changed(text: string) {
    setAction(null);
    setStatus({ kind: 'success', text });
    const [upcoming, past] = await Promise.all([fetchPage('upcoming'), fetchPage('past')]);
    if (!upcoming.ok) return showError(upcoming.error);
    if (!past.ok) return showError(past.error);
    setLists({ upcoming: upcoming.data, past: past.data });
  }

  async function loadMore(section: ActivitySection) {
    const result = await fetchPage(section, lists[section].nextCursor!);
    if (!result.ok) return showError(result.error);
    setLists((l) => ({
      ...l,
      [section]: {
        ...result.data,
        activities: [...l[section].activities, ...result.data.activities],
      },
    }));
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]!;
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  const timeline = (section: ActivitySection) => {
    const list = lists[section];
    return (
      <section aria-labelledby={`${id}-${section}`} data-testid={`activities-${section}`}>
        <h3 id={`${id}-${section}`} className="m-0 text-sm font-semibold">
          {t(section, { count: list.totalCount })}
        </h3>
        {list.activities.length === 0 ? (
          <p className="m-0 py-2 text-[13px] text-[#5C5C5C]">
            {t(section === 'upcoming' ? 'noUpcoming' : 'noPast')}
          </p>
        ) : (
          <ul className="m-0 list-none p-0">
            {list.activities.map((activity) => (
              <ActivityItem
                key={activity.id}
                activity={activity}
                currentRecordId={record.id}
                onEdit={() => setAction({ type: 'edit', activity })}
                onDelete={() => setAction({ type: 'delete', activity })}
                onCompleted={(task) =>
                  void changed(
                    t(task.status === 'completed' ? 'completed' : 'reopened', {
                      subject: task.subject,
                    }),
                  )
                }
                onError={showError}
              />
            ))}
          </ul>
        )}
        {list.nextCursor && (
          <button
            type="button"
            className={`${buttonClass} mt-2`}
            onClick={() => void loadMore(section)}
          >
            {t('loadMore')}
          </button>
        )}
      </section>
    );
  };

  return (
    <aside
      className={`${cardClass} flex w-full flex-col gap-3 px-4 py-4 lg:w-[380px] lg:shrink-0`}
      aria-label={t('panel')}
      data-testid="activity-panel"
    >
      <div
        role="tablist"
        aria-label={t('tabsLabel')}
        className="flex gap-1 border-b border-[#DDDBDA]"
      >
        {tabs.map((key) => (
          <button
            key={key}
            ref={(el) => {
              tabRefs.current[key] = el;
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${key}`}
            aria-selected={key === tab}
            aria-controls={`${id}-panel-${key}`}
            tabIndex={key === tab ? 0 : -1}
            onClick={() => setTab(key)}
            onKeyDown={onTabKeyDown}
            className={cn(
              'h-9 border-b-[3px] px-3 text-sm',
              key === tab
                ? 'border-primary font-bold text-primary'
                : 'border-transparent text-[#3E3E3C] hover:text-foreground',
            )}
          >
            {t(key)}
          </button>
        ))}
      </div>
      {/* All panels stay mounted: switching tabs keeps what was typed. */}
      {tabs.map((key) => (
        <div
          key={key}
          role="tabpanel"
          id={`${id}-panel-${key}`}
          aria-labelledby={`${id}-tab-${key}`}
          hidden={key !== tab}
        >
          {key === 'note' && notes}
          {(key === 'task' || key === 'event') && (
            <ActivityForm
              key={formKey}
              kind={key}
              activity={null}
              initial={initial}
              onSaved={(a) => {
                setFormKey((k) => k + 1);
                void changed(t('created', { subject: a.subject }));
              }}
            />
          )}
        </div>
      ))}
      <div className={tab === 'note' ? 'hidden' : 'flex flex-col gap-3'}>
        <StatusMessage status={status} testId="activity-status" />
        {timeline('upcoming')}
        {timeline('past')}
      </div>
      <ActivityDialogs
        action={action}
        onClose={() => setAction(null)}
        onSaved={(a) => void changed(t('saved', { subject: a.subject }))}
        onDeleted={(a) => void changed(t('deleted', { subject: a.subject }))}
      />
    </aside>
  );
}
