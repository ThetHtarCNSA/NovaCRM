'use client';

import type { ProfileSummary, RoleSummary, UserSummary } from '@novacrm/shared';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { apiRequest } from '@/lib/api-error';
import { localizedLabel } from '@/lib/labels';
import { displayName } from '@/lib/user-name';
import { StatusMessage, type Status } from './status-message';
import { buttonClass, cardClass, primaryButtonClass, tableClass } from './styles';
import { UserFormDialog } from './user-form-dialog';

type Props = {
  initialUsers: UserSummary[];
  roles: RoleSummary[];
  profiles: ProfileSummary[];
  /** The signed-in admin: cannot be deactivated from here. */
  currentUserId: string;
};

type DialogState = { mode: 'create' } | { mode: 'edit'; user: UserSummary } | null;

/** Setup > Users: users table with active toggle, new / edit user dialog. */
export function UsersManager({ initialUsers, roles, profiles, currentUserId }: Props) {
  const t = useTranslations('Users');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const format = useFormatter();

  const [users, setUsers] = useState(initialUsers);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);

  function replaceUser(user: UserSummary) {
    setUsers((list) => {
      const found = list.some((u) => u.id === user.id);
      return found ? list.map((u) => (u.id === user.id ? user : u)) : [...list, user];
    });
  }

  async function setActive(user: UserSummary, active: boolean) {
    setPendingId(user.id);
    setStatus(null);
    const result = await apiRequest<UserSummary>(
      'POST',
      `/users/${user.id}/${active ? 'activate' : 'deactivate'}`,
      { locale },
    );
    setPendingId(null);
    if (result.ok) {
      replaceUser(result.data);
      const name = displayName(result.data);
      setStatus({ kind: 'success', text: t(active ? 'activated' : 'deactivated', { name }) });
    } else {
      setStatus({
        kind: 'error',
        text:
          result.error.message ??
          tCommon(result.error.code === 'NETWORK' ? 'networkError' : 'unknownError'),
      });
    }
  }

  function onSaved(user: UserSummary, created: boolean) {
    replaceUser(user);
    setDialog(null);
    setStatus({
      kind: 'success',
      text: t(created ? 'created' : 'saved', { name: displayName(user) }),
    });
  }

  return (
    <>
      <section className={`${cardClass} flex flex-wrap items-center gap-3 px-5 py-4`}>
        <div className="flex-[1_1_300px]">
          <h1 className="m-0 text-xl font-bold">{t('pageTitle')}</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">{t('description')}</p>
        </div>
        <button
          type="button"
          className={primaryButtonClass}
          onClick={() => {
            setStatus(null);
            setDialog({ mode: 'create' });
          }}
        >
          + {t('newUser')}
        </button>
      </section>

      <StatusMessage status={status} />

      <section className={`${cardClass} overflow-x-auto`}>
        <table className={`${tableClass} min-w-[820px]`} data-testid="users-table">
          <thead>
            <tr>
              <th scope="col">{t('name')}</th>
              <th scope="col">{t('email')}</th>
              <th scope="col">{t('role')}</th>
              <th scope="col">{t('profile')}</th>
              <th scope="col">{t('lastLogin')}</th>
              <th scope="col">{t('active')}</th>
              <th scope="col">
                <span className="sr-only">{t('actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.length === 0 && (
              <tr>
                <td colSpan={7} className="text-center text-muted-foreground">
                  {t('noUsers')}
                </td>
              </tr>
            )}
            {users.map((user) => {
              const name = displayName(user);
              const isSelf = user.id === currentUserId;
              return (
                <tr key={user.id} data-testid={`user-row-${user.email}`}>
                  <th scope="row" className="font-semibold">
                    {name}
                    {user.status === 'locked' && (
                      <span className="ml-2 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#92400E]">
                        {t('locked')}
                      </span>
                    )}
                  </th>
                  <td>{user.email}</td>
                  <td>{user.role ? localizedLabel(user.role, locale) : '—'}</td>
                  <td>{localizedLabel(user.profile, locale)}</td>
                  <td className="whitespace-nowrap">
                    {user.lastLoginAt
                      ? format.dateTime(new Date(user.lastLoginAt), {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })
                      : t('never')}
                  </td>
                  <td>
                    <Switch
                      checked={user.status === 'active'}
                      disabled={isSelf || pendingId === user.id}
                      onCheckedChange={(checked) => setActive(user, checked)}
                      aria-label={t('activeLabel', { name })}
                      title={isSelf ? t('selfHint') : undefined}
                    />
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      className={buttonClass}
                      aria-label={t('editLabel', { name })}
                      onClick={() => {
                        setStatus(null);
                        setDialog({ mode: 'edit', user });
                      }}
                    >
                      {t('edit')}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {dialog && (
        <UserFormDialog
          key={dialog.mode === 'edit' ? dialog.user.id : 'new'}
          user={dialog.mode === 'edit' ? dialog.user : null}
          isSelf={dialog.mode === 'edit' && dialog.user.id === currentUserId}
          roles={roles}
          profiles={profiles}
          onClose={() => setDialog(null)}
          onSaved={onSaved}
        />
      )}
    </>
  );
}
