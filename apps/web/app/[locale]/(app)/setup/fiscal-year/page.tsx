import type { TenantSettings } from '@novacrm/shared';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { FiscalYearSettings } from '@/components/setup/fiscal-year-settings';
import { requireAdmin } from '@/lib/require-admin';
import { apiGet } from '@/lib/server-api';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'FiscalYear' });
  return { title: `${t('pageTitle')} | NovaCRM` };
}

/** Setup > Fiscal Year (admin only: checked here and by the API). */
export default async function FiscalYearPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireAdmin(locale);
  return <FiscalYearSettings initial={await apiGet<TenantSettings>('/tenant-settings', locale)} />;
}
