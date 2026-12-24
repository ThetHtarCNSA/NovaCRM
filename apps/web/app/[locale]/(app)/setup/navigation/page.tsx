import type { DefaultNavigation as DefaultNavigationData } from '@novacrm/shared';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { DefaultNavigation } from '@/components/setup/default-navigation';
import { requireAdmin } from '@/lib/require-admin';
import { apiGet } from '@/lib/server-api';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'SetupNavigation' });
  return { title: `${t('pageTitle')} | NovaCRM` };
}

/** Setup > Navigation (admin only: checked here and by the API). */
export default async function SetupNavigationPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireAdmin(locale);
  return (
    <DefaultNavigation
      initial={await apiGet<DefaultNavigationData>('/navigation/default', locale)}
    />
  );
}
