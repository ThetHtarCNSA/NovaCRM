'use client';

import {
  type CreateUserRequest,
  PASSWORD_MIN_LENGTH,
  type ProfileSummary,
  type RoleSummary,
  type UpdateUserRequest,
  type UserSummary,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { type ApiFailure, apiRequest } from '@/lib/api-error';
import { defaultPermissionProfile, localizedLabel } from '@/lib/labels';
import {
  buttonClass,
  inputClass,
  labelClass,
  primaryButtonClass,
  selectTriggerClass,
} from './styles';

/** Radix Select items cannot have an empty value: this stands for "no role". */
const NO_ROLE = '__none__';

type Props = {
  /** null: create a new user. */
  user: UserSummary | null;
  /** Editing yourself: the profile cannot be changed (the API refuses it too). */
  isSelf: boolean;
  roles: RoleSummary[];
  profiles: ProfileSummary[];
  onClose: () => void;
  onSaved: (user: UserSummary, created: boolean) => void;
};

type Form = {
  lastName: string;
  firstName: string;
  email: string;
  roleId: string;
  profileId: string;
  locale: 'ja' | 'en';
  password: string;
};

/** New user / edit user modal (prototype: 新規ユーザー). */
export function UserFormDialog({ user, isSelf, roles, profiles, onClose, onSaved }: Props) {
  const t = useTranslations('Users');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const ids = useId();
  const creating = user === null;

  const [form, setForm] = useState<Form>(() => ({
    lastName: user?.lastName ?? '',
    firstName: user?.firstName ?? '',
    email: user?.email ?? '',
    roleId: user?.role?.id ?? NO_ROLE,
    profileId: user?.profile.id ?? defaultPermissionProfile(profiles)?.id ?? '',
    locale: user?.locale ?? 'ja',
    password: '',
  }));
  const [error, setError] = useState<ApiFailure | null>(null);
  const [pending, setPending] = useState(false);

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);

    const common = {
      email: form.email,
      lastName: form.lastName,
      firstName: form.firstName,
      roleId: form.roleId === NO_ROLE ? null : form.roleId,
      locale: form.locale,
    };
    const result = creating
      ? await apiRequest<UserSummary>('POST', '/users', {
          locale,
          body: {
            ...common,
            profileId: form.profileId,
            password: form.password,
          } satisfies CreateUserRequest,
        })
      : await apiRequest<UserSummary>('PATCH', `/users/${user.id}`, {
          locale,
          body: {
            ...common,
            ...(isSelf ? {} : { profileId: form.profileId }),
          } satisfies UpdateUserRequest,
        });

    setPending(false);
    if (result.ok) onSaved(result.data, creating);
    else setError(result.error);
  }

  const fieldError = (path: string) => error?.fieldErrors[path];
  const formError =
    error &&
    (error.code === 'NETWORK'
      ? tCommon('networkError')
      : (error.message ?? tCommon('unknownError')));

  const field = (key: keyof Form, label: string, input: ReactNode, hint?: string) => {
    const message = fieldError(key);
    return (
      <div className={labelClass}>
        <label htmlFor={`${ids}-${key}`}>{label}</label>
        {input}
        {hint && !message && (
          <p id={`${ids}-${key}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )}
        {message && (
          <p id={`${ids}-${key}-error`} className="text-xs text-destructive">
            {message}
          </p>
        )}
      </div>
    );
  };

  const textInput = (
    key: 'lastName' | 'firstName' | 'email' | 'password',
    type: string,
    autoComplete: string,
    hasHint = false,
  ) => (
    <input
      id={`${ids}-${key}`}
      type={type}
      autoComplete={autoComplete}
      className={inputClass}
      value={form[key]}
      onChange={(e) => set(key, e.target.value)}
      aria-invalid={fieldError(key) ? true : undefined}
      aria-describedby={
        fieldError(key) ? `${ids}-${key}-error` : hasHint ? `${ids}-${key}-hint` : undefined
      }
    />
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-[520px]" closeLabel={tCommon('close')}>
        <form onSubmit={onSubmit} noValidate>
          <DialogHeader className="border-b border-[#E5E5E5] px-5 py-4">
            <DialogTitle className="text-lg font-bold">
              {creating ? t('newUser') : t('editUser')}
            </DialogTitle>
            <DialogDescription className="sr-only">{t('description')}</DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3.5 p-5">
            {formError && (
              <p
                role="alert"
                data-testid="user-form-error"
                className="rounded-md bg-[#FEF2F2] px-3 py-2.5 text-[13px] text-[#B91C1C]"
              >
                {formError}
              </p>
            )}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              {field('lastName', t('lastName'), textInput('lastName', 'text', 'off'))}
              {field('firstName', t('firstName'), textInput('firstName', 'text', 'off'))}
            </div>
            {field('email', t('email'), textInput('email', 'email', 'off'))}
            {field(
              'roleId',
              t('role'),
              <Select value={form.roleId} onValueChange={(v) => set('roleId', v)}>
                <SelectTrigger id={`${ids}-roleId`} className={selectTriggerClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_ROLE}>{t('noRole')}</SelectItem>
                  {roles.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {localizedLabel(r, locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>,
            )}
            {field(
              'profileId',
              t('profile'),
              <Select
                value={form.profileId}
                onValueChange={(v) => set('profileId', v)}
                disabled={isSelf}
              >
                <SelectTrigger id={`${ids}-profileId`} className={selectTriggerClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {profiles.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {localizedLabel(p, locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>,
              isSelf ? t('selfHint') : undefined,
            )}
            {field(
              'locale',
              t('language'),
              <Select value={form.locale} onValueChange={(v) => set('locale', v as 'ja' | 'en')}>
                <SelectTrigger id={`${ids}-locale`} className={selectTriggerClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ja">{t('languageJa')}</SelectItem>
                  <SelectItem value="en">{t('languageEn')}</SelectItem>
                </SelectContent>
              </Select>,
            )}
            {creating &&
              field(
                'password',
                t('password'),
                textInput('password', 'password', 'new-password', true),
                t('passwordHint', { min: PASSWORD_MIN_LENGTH }),
              )}
          </div>

          <DialogFooter className="mx-0 mb-0 rounded-b-xl border-[#E5E5E5] bg-[#FAFAF9] px-5 py-3.5">
            <button type="button" className={buttonClass} onClick={onClose} disabled={pending}>
              {tCommon('cancel')}
            </button>
            <button type="submit" className={primaryButtonClass} disabled={pending}>
              {pending ? tCommon('saving') : tCommon('save')}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
