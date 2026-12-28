import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { DashboardBuilder } from '@/components/dashboards/dashboard-builder';
import { loadReports } from '@/lib/load-reports';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Dashboards' });
  return { title: `${t('new')} | NovaCRM` };
}

export default async function NewDashboardPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <DashboardBuilder dashboard={null} reports={await loadReports(locale)} />;
}
