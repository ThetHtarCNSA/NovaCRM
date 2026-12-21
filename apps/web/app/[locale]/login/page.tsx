import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { LocaleSwitch } from '@/components/locale-switch';
import { LoginForm } from '@/components/login-form';
import { redirect } from '@/i18n/navigation';
import { HOME_PATH, safeNextPath } from '@/lib/auth-paths';
import { getCurrentUser } from '@/lib/session';

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string | string[] }>;
};

export async function generateMetadata({ params }: Pick<Props, 'params'>): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Login' });
  return { title: `${t('pageTitle')} | NovaCRM` };
}

export default async function LoginPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const next = safeNextPath((await searchParams).next);

  // Already signed in: skip the form.
  if (await getCurrentUser()) redirect({ href: next, locale });

  const t = await getTranslations('Login');

  return (
    <main className="flex min-h-screen items-center justify-center bg-primary p-6">
      <div className="flex w-full max-w-[420px] flex-col gap-[18px] rounded-lg border border-[#DDDBDA] bg-card px-8 py-9">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              aria-hidden="true"
              className="flex size-9 items-center justify-center rounded-lg bg-primary font-bold text-primary-foreground"
            >
              N
            </div>
            <div className="text-xl font-bold">NovaCRM</div>
          </div>
          <LocaleSwitch variant="light" query={next === HOME_PATH ? undefined : { next }} />
        </div>
        <div>
          <h1 className="m-0 text-[22px] font-bold">{t('heading')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subheading')}</p>
        </div>
        <LoginForm next={next} />
      </div>
    </main>
  );
}
