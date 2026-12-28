import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { DashboardView } from '@/components/dashboards/dashboard-view';
import { dashboardName } from '@/lib/dashboard';
import { loadDashboard } from '@/lib/load-dashboards';

type Props = { params: Promise<{ locale: string; id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  return { title: `${dashboardName(await loadDashboard(id, locale), locale)} | NovaCRM` };
}

export default async function DashboardPage({ params }: Props) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return <DashboardView dashboard={await loadDashboard(id, locale)} />;
}
