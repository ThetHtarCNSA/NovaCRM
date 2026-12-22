import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ObjectForm } from '@/components/setup/objects/object-form';
import { requireAdmin } from '@/lib/require-admin';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'ObjectForm' });
  return { title: `${t('newTitle')} | NovaCRM` };
}

/** Setup > Object Manager > New Custom Object. */
export default async function NewObjectPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireAdmin(locale);
  return <ObjectForm object={null} />;
}
