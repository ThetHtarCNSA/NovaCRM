import type { ObjectSummary } from '@novacrm/shared';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ObjectList } from '@/components/setup/objects/object-list';
import { requireAdmin } from '@/lib/require-admin';
import { apiGet } from '@/lib/server-api';

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ deleted?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'ObjectManager' });
  return { title: `${t('pageTitle')} | NovaCRM` };
}

/** Setup > Object Manager: standard and custom objects (admin only). */
export default async function ObjectManagerPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireAdmin(locale);

  const [objects, { deleted }] = await Promise.all([
    apiGet<ObjectSummary[]>('/metadata/objects', locale),
    searchParams,
  ]);
  return (
    <ObjectList objects={objects} deletedLabel={typeof deleted === 'string' ? deleted : null} />
  );
}
