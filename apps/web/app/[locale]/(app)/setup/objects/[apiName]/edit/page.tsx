import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ObjectForm } from '@/components/setup/objects/object-form';
import { localizedLabel } from '@/lib/labels';
import { loadObject } from '@/lib/load-object';
import { requireAdmin } from '@/lib/require-admin';

type Props = { params: Promise<{ locale: string; apiName: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, apiName } = await params;
  const t = await getTranslations({ locale, namespace: 'ObjectForm' });
  const object = await loadObject(apiName, locale);
  return {
    title: `${object.isCustom ? t('editTitle') : t('editStandardTitle')}: ${localizedLabel(object, locale)} | NovaCRM`,
  };
}

/** Setup > Object Manager > Edit: the New Custom Object page with the object's values. */
export default async function EditObjectPage({ params }: Props) {
  const { locale, apiName } = await params;
  setRequestLocale(locale);
  await requireAdmin(locale);
  const object = await loadObject(apiName, locale);
  return <ObjectForm key={object.updatedAt} object={object} />;
}
