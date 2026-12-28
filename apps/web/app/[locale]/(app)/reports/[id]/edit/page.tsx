import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { ReportBuilder } from '@/components/reports/report-builder';
import { redirect } from '@/i18n/navigation';
import { loadBuilder, loadReport } from '@/lib/load-reports';
import { reportPath } from '@/lib/report';

type Props = { params: Promise<{ locale: string; id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Reports' });
  return { title: `${t('editTitle')} | NovaCRM` };
}

export default async function EditReportPage({ params }: Props) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const report = await loadReport(id, locale);
  if (!report.editable) return redirect({ href: reportPath(id), locale });
  const builder = await loadBuilder(report.definition, locale);
  if (!builder) notFound();
  return <ReportBuilder key={report.updatedAt} {...builder} report={report} copy={false} />;
}
