import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { DashboardBuilder } from '@/components/dashboards/dashboard-builder';
import { redirect } from '@/i18n/navigation';
import { dashboardPath } from '@/lib/dashboard';
import { loadDashboard } from '@/lib/load-dashboards';
import { loadReports } from '@/lib/load-reports';

type Props = { params: Promise<{ locale: string; id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Dashboards' });
  return { title: `${t('editTitle')} | NovaCRM` };
}

export default async function EditDashboardPage({ params }: Props) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const [dashboard, reports] = await Promise.all([loadDashboard(id, locale), loadReports(locale)]);
  if (!dashboard.editable) return redirect({ href: dashboardPath(id), locale });
  return <DashboardBuilder key={dashboard.updatedAt} dashboard={dashboard} reports={reports} />;
}
