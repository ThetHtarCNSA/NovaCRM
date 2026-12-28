import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { ReportView } from '@/components/reports/report-view';
import { loadReport } from '@/lib/load-reports';
import { reportName } from '@/lib/report';

type Props = { params: Promise<{ locale: string; id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  return { title: `${reportName(await loadReport(id, locale), locale)} | NovaCRM` };
}

export default async function ReportPage({ params }: Props) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const report = await loadReport(id, locale);
  return <ReportView key={`${report.id}|${report.updatedAt}`} report={report} />;
}
