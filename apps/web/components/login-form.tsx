'use client';

import { loginRequestSchema } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { type LoginErrorKey, loginErrorKey } from '@/lib/login-errors';

type Props = {
  /** Locale-less path to open after login (already checked by safeNextPath). */
  next: string;
};

const inputClass =
  'min-h-[38px] w-full rounded-md border border-[#A8A8A8] bg-white px-2.5 text-sm text-foreground ' +
  'focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

export function LoginForm({ next }: Props) {
  const t = useTranslations('Login');
  const tError = useTranslations('LoginErrors');
  const locale = useLocale();
  const router = useRouter();
  const errorId = useId();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState<LoginErrorKey | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const parsed = loginRequestSchema.safeParse({ email, password, rememberMe });
    if (!parsed.success) {
      setError('invalidInput');
      return;
    }

    setPending(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'accept-language': locale },
        body: JSON.stringify(parsed.data),
        credentials: 'same-origin',
      });
      if (res.ok) {
        router.replace(next);
        return; // keep the button disabled while the next page loads
      }
      setError(loginErrorKey(await res.json().catch(() => null)));
    } catch {
      setError('network');
    }
    setPending(false);
  }

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-[18px]"
      aria-describedby={error ? errorId : undefined}
    >
      {error && (
        <p
          id={errorId}
          role="alert"
          data-testid="login-error"
          className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          {tError(error)}
        </p>
      )}
      <label className="flex flex-col gap-1.5 text-[13px] text-[#3E3E3C]">
        {t('email')}
        <input
          className={inputClass}
          type="email"
          name="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-[13px] text-[#3E3E3C]">
        {t('password')}
        <input
          className={inputClass}
          type="password"
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <label className="flex cursor-pointer items-start gap-2 text-[13px] text-[#3E3E3C]">
        <input
          type="checkbox"
          name="rememberMe"
          className="mt-px size-[18px] flex-none accent-primary"
          checked={rememberMe}
          onChange={(e) => setRememberMe(e.target.checked)}
        />
        {t('rememberMe')}
      </label>
      <button
        type="submit"
        disabled={pending}
        className="h-11 rounded-md border border-primary bg-primary px-4 text-[15px] font-semibold text-primary-foreground hover:bg-[#08427A] disabled:cursor-wait disabled:opacity-70"
      >
        {pending ? t('submitting') : t('submit')}
      </button>
    </form>
  );
}
