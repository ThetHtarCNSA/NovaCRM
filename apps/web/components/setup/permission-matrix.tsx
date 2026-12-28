'use client';

import {
  OBJECT_ACTIONS,
  type ObjectAction,
  type ObjectPermissionRow,
  type ProfileObjectPermissions,
  type ProfileSummary,
  setObjectPermission,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel, localizedPlural } from '@/lib/labels';
import { changedPermissionRows } from '@/lib/object-permissions';
import { StatusMessage, type Status } from './status-message';
import {
  cardClass,
  labelClass,
  primaryButtonClass,
  selectTriggerClass,
  tableClass,
} from './styles';

type Props = {
  profiles: ProfileSummary[];
  /** Matrix of the profile shown first (null when the tenant has no profiles). */
  initial: ProfileObjectPermissions | null;
};

const ACTION_LABEL_KEY = {
  read: 'read',
  create: 'create',
  edit: 'edit',
  delete: 'delete',
} as const satisfies Record<ObjectAction, string>;

/** Setup > Roles & permissions: profile select + object permission matrix. */
export function PermissionMatrix({ profiles, initial }: Props) {
  const t = useTranslations('Permissions');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const selectId = useId();

  const [saved, setSaved] = useState(initial);
  const [rows, setRows] = useState<ObjectPermissionRow[]>(initial?.permissions ?? []);
  const [editActivities, setEditActivities] = useState(initial?.profile.editActivities ?? false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);

  const activitiesChanged = saved !== null && editActivities !== saved.profile.editActivities;
  const dirty =
    saved !== null &&
    (activitiesChanged || JSON.stringify(rows) !== JSON.stringify(saved.permissions));
  const editable = saved?.editable ?? false;
  const busy = loading || saving;

  function showError(code: string, message: string | null) {
    setStatus({
      kind: 'error',
      text: code === 'NETWORK' ? tCommon('networkError') : (message ?? tCommon('unknownError')),
    });
  }

  async function selectProfile(profileId: string) {
    if (profileId === saved?.profile.id) return;
    if (dirty && !window.confirm(t('discardConfirm'))) return;
    setLoading(true);
    setStatus(null);
    const result = await apiRequest<ProfileObjectPermissions>(
      'GET',
      `/profiles/${profileId}/object-permissions`,
      { locale },
    );
    setLoading(false);
    if (result.ok) {
      setSaved(result.data);
      setRows(result.data.permissions);
      setEditActivities(result.data.profile.editActivities);
    } else {
      showError(result.error.code, result.error.message);
    }
  }

  function toggle(objectId: string, action: ObjectAction, value: boolean) {
    setStatus(null);
    setRows((list) =>
      list.map((row) =>
        row.objectId === objectId ? { ...row, ...setObjectPermission(row, action, value) } : row,
      ),
    );
  }

  async function save() {
    if (!saved || !dirty) return;
    setSaving(true);
    setStatus(null);
    // Only the changed rows: objects deleted meanwhile do not fail the save.
    const body = {
      ...changedPermissionRows(saved.permissions, rows),
      ...(activitiesChanged ? { editActivities } : {}),
    };
    const result = await apiRequest<ProfileObjectPermissions>(
      'PUT',
      `/profiles/${saved.profile.id}/object-permissions`,
      { locale, body },
    );
    setSaving(false);
    if (result.ok) {
      setSaved(result.data);
      setRows(result.data.permissions);
      setEditActivities(result.data.profile.editActivities);
      setStatus({ kind: 'success', text: t('saved') });
    } else {
      showError(result.error.code, result.error.message);
    }
  }

  return (
    <>
      <section className={`${cardClass} flex flex-wrap items-end gap-3 px-5 py-4`}>
        <div className="flex-[1_1_300px]">
          <h1 className="m-0 text-xl font-bold">{t('pageTitle')}</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">{t('description')}</p>
        </div>
        <div className={`${labelClass} w-60`}>
          <label htmlFor={selectId}>{t('profile')}</label>
          <Select
            value={saved?.profile.id ?? ''}
            onValueChange={selectProfile}
            disabled={busy || profiles.length === 0}
          >
            <SelectTrigger id={selectId} className={selectTriggerClass}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {profiles.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {localizedLabel(p, locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>

      <StatusMessage status={status} />

      <section className={`${cardClass} overflow-x-auto`} aria-busy={loading}>
        <p className="border-b border-[#E5E5E5] px-3 py-2.5 text-[13px] text-muted-foreground">
          {editable ? t('rulesNote') : t('adminNote')}
        </p>
        <table className={`${tableClass} min-w-[560px]`} data-testid="permission-matrix">
          <thead>
            <tr>
              <th scope="col" className="w-[36%]">
                {t('object')}
              </th>
              {OBJECT_ACTIONS.map((action) => (
                <th key={action} scope="col" className="w-[16%]">
                  {t(ACTION_LABEL_KEY[action])}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="text-center text-muted-foreground">
                  {loading ? t('loading') : t('noObjects')}
                </td>
              </tr>
            )}
            {rows.map((row) => {
              const objectLabel = localizedPlural(row, locale);
              return (
                <tr key={row.objectId}>
                  <th scope="row" className="font-semibold">
                    {objectLabel}
                  </th>
                  {OBJECT_ACTIONS.map((action) => (
                    <td key={action}>
                      <Checkbox
                        className="size-[18px]"
                        checked={row[action]}
                        disabled={!editable || busy}
                        onCheckedChange={(checked) =>
                          toggle(row.objectId, action, checked === true)
                        }
                        aria-label={t('cellLabel', {
                          object: objectLabel,
                          permission: t(ACTION_LABEL_KEY[action]),
                        })}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex flex-col gap-1.5 px-3 py-3" data-testid="general-permissions">
          <h2 className="m-0 text-sm font-bold">{t('general')}</h2>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              className="mt-0.5 size-[18px]"
              checked={editActivities}
              disabled={!editable || busy}
              onCheckedChange={(checked) => {
                setStatus(null);
                setEditActivities(checked === true);
              }}
              aria-describedby="edit-activities-hint"
            />
            <span className="font-semibold">{t('editActivities')}</span>
          </label>
          <p id="edit-activities-hint" className="m-0 pl-[26px] text-[13px] text-muted-foreground">
            {t('editActivitiesHint')}
          </p>
        </div>
        {editable && (
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#E5E5E5] px-3 py-3">
            {dirty && <span className="text-[13px] text-[#92400E]">{t('unsaved')}</span>}
            <button
              type="button"
              className={primaryButtonClass}
              onClick={save}
              disabled={!dirty || busy}
            >
              {saving ? tCommon('saving') : tCommon('save')}
            </button>
          </div>
        )}
      </section>
    </>
  );
}
