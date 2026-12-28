import type { MyTasksResponse } from '@novacrm/shared';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { MyTasks } from '@/components/activities/my-tasks';
import { apiGet } from '@/lib/server-api';
import { getCurrentUser } from '@/lib/session';
import { displayName } from '@/lib/user-name';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Home' });
  return { title: `${t('pageTitle')} | NovaCRM` };
}

export default async function HomePage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('Home');
  // The (app) layout has already redirected when there is no session.
  const me = await getCurrentUser();
  if (!me) return null;
  const tasks = await apiGet<MyTasksResponse>(
    `/activities/my-tasks?locale=${encodeURIComponent(locale)}`,
    locale,
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-5 sm:mt-6">
      <section className="rounded-lg border border-[#DDDBDA] bg-card p-8">
        <h1 className="text-2xl font-bold text-primary">
          {t('greeting', { name: displayName(me.user) })}
        </h1>
        <p className="mt-2 text-muted-foreground">{t('lead')}</p>
      </section>
      <MyTasks initial={tasks} />
    </div>
  );
}
