'use client';

import type { ActivitySummary } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { buttonClass, dangerButtonClass } from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { activityValues } from '@/lib/activities';
import { apiRequest } from '@/lib/api-error';
import { ActivityForm } from './activity-form';

/** What the user is doing with one activity of a list. */
export type ActivityAction = { type: 'edit' | 'delete'; activity: ActivitySummary };

type Props = {
  action: ActivityAction | null;
  onClose: () => void;
  onSaved: (activity: ActivitySummary) => void;
  onDeleted: (activity: ActivitySummary) => void;
};

/** Edit dialog and delete confirmation of an activity. */
export function ActivityDialogs({ action, onClose, onSaved, onDeleted }: Props) {
  const t = useTranslations('Activities');
  const tCommon = useTranslations('Common');
  if (!action) return null;
  const { activity } = action;
  if (action.type === 'delete') {
    return (
      <DeleteDialog activity={activity} onClose={onClose} onDeleted={() => onDeleted(activity)} />
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        closeLabel={tCommon('close')}
        className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{t(activity.kind === 'task' ? 'editTask' : 'editEvent')}</DialogTitle>
        </DialogHeader>
        <ActivityForm
          kind={activity.kind}
          activity={activity}
          initial={activityValues(activity)}
          expanded
          onSaved={onSaved}
          onCancel={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  activity,
  onClose,
  onDeleted,
}: {
  activity: ActivitySummary;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const t = useTranslations('Activities');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await apiRequest<null>('DELETE', `/activities/${activity.id}`, { locale });
    setPending(false);
    // 404: someone else deleted it meanwhile; it leaves the list too.
    if (result.ok || result.error.status === 404) onDeleted();
    else {
      setError(
        result.error.code === 'NETWORK'
          ? tCommon('networkError')
          : (result.error.message ?? tCommon('unknownError')),
      );
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('deleteTitle')}</DialogTitle>
          <DialogDescription>{t('deleteConfirm', { subject: activity.subject })}</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="m-0 text-[13px] text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <button type="button" className={buttonClass} disabled={pending} onClick={onClose}>
            {tCommon('cancel')}
          </button>
          <button
            type="button"
            className={dangerButtonClass}
            disabled={pending}
            onClick={() => void remove()}
          >
            {pending ? t('deleting') : t('delete')}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
