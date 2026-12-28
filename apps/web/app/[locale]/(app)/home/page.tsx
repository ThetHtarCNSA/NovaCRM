import type { MyTasksResponse, RecentRecordsResponse } from '@novacrm/shared';
import type { Metadata } from 'next';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { MyTasks } from '@/components/activities/my-tasks';
import { HomeDashboard } from '@/components/home/home-dashboard';
import { RecentRecords } from '@/components/home/recent-records';
import { loadDashboard, loadDashboards } from '@/lib/load-dashboards';
import { apiGet } from '@/lib/server-api';
import { getCurrentUser } from '@/lib/session';
import { displayName } from '@/lib/user-name';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Home' });
  return { title: `${t('pageTitle')} | NovaCRM` };
}

/** Home (prototype): greeting, the user's dashboard, 自分の ToDo and 最近使ったデータ. */
export default async function HomePage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('Home');
  const format = await getFormatter();
  // The (app) layout has already redirected when there is no session.
  const me = await getCurrentUser();
  if (!me) return null;
  const [tasks, recent, list] = await Promise.all([
    apiGet<MyTasksResponse>(`/activities/my-tasks?locale=${encodeURIComponent(locale)}`, locale),
    apiGet<RecentRecordsResponse>('/search/recent', locale),
    loadDashboards(locale),
  ]);
  const dashboard = list.homeId === null ? null : await loadDashboard(list.homeId, locale);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 p-5">
      <div>
        <h1 className="m-0 text-[22px] font-bold">
          {t('greeting', { name: displayName(me.user) })}
        </h1>
        <p className="mt-1 mb-0 text-muted-foreground">
          {format.dateTime(new Date(), { timeZone: 'Asia/Tokyo', dateStyle: 'full' })}
        </p>
      </div>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <HomeDashboard list={list} dashboard={dashboard} />
        <div className="flex min-w-0 flex-col gap-4">
          <MyTasks initial={tasks} />
          <RecentRecords recent={recent} />
        </div>
      </div>
    </div>
  );
}
