import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { DashboardList } from '@/components/dashboards/dashboard-list';
import { loadDashboards } from '@/lib/load-dashboards';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Dashboards' });
  return { title: `${t('pageTitle')} | NovaCRM` };
}

export default async function DashboardsPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { dashboards } = await loadDashboards(locale);
  return <DashboardList dashboards={dashboards} />;
}
