import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ReportBuilder } from '@/components/reports/report-builder';
import { ReportTypeChooser } from '@/components/reports/report-type-chooser';
import { loadBuilder, loadReport, loadReportTypes } from '@/lib/load-reports';

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Reports' });
  return { title: `${t('newTitle')} | NovaCRM` };
}

/** ?from=<report> copies a report; ?object=&via=&join= is a new one; else the type is chosen first. */
export default async function NewReportPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === 'string' ? query[key] : null);
  const from = text('from');
  const report = from ? await loadReport(from, locale) : null;
  const objectApiName = text('object');
  const target =
    report?.definition ??
    (objectApiName && {
      objectApiName,
      relationship: text('via'),
      join: text('join') === 'left' ? ('left' as const) : ('inner' as const),
    });
  const builder = target ? await loadBuilder(target, locale) : null;
  if (!builder) return <ReportTypeChooser types={await loadReportTypes(locale)} />;
  return (
    <ReportBuilder
      key={JSON.stringify(builder.target)}
      {...builder}
      report={report}
      copy={report !== null}
    />
  );
}
