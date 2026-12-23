import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ObjectDetailView } from '@/components/setup/objects/object-detail-view';
import { localizedLabel } from '@/lib/labels';
import { loadObject } from '@/lib/load-object';
import { parseObjectTab } from '@/lib/object-form';
import { requireAdmin } from '@/lib/require-admin';

type Props = {
  params: Promise<{ locale: string; apiName: string }>;
  searchParams: Promise<{
    tab?: string | string[];
    status?: string | string[];
    fieldDeleted?: string | string[];
  }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, apiName } = await params;
  const t = await getTranslations({ locale, namespace: 'ObjectManager' });
  const object = await loadObject(apiName, locale);
  return { title: `${localizedLabel(object, locale)} | ${t('pageTitle')} | NovaCRM` };
}

/** Setup > Object Manager > one object (Details / Fields & Relationships / Page Layout). */
export default async function ObjectPage({ params, searchParams }: Props) {
  const { locale, apiName } = await params;
  setRequestLocale(locale);
  await requireAdmin(locale);

  const [object, query, t, tf] = await Promise.all([
    loadObject(apiName, locale),
    searchParams,
    getTranslations({ locale, namespace: 'ObjectForm' }),
    getTranslations({ locale, namespace: 'FieldDetail' }),
  ]);
  const label = localizedLabel(object, locale);
  const status =
    query.status === 'created'
      ? { kind: 'success' as const, text: t('created', { label }) }
      : query.status === 'saved'
        ? { kind: 'success' as const, text: t('saved', { label }) }
        : typeof query.fieldDeleted === 'string'
          ? { kind: 'success' as const, text: tf('deleted', { label: query.fieldDeleted }) }
          : null;

  return (
    <ObjectDetailView
      // A new object (or a saved edit) starts again from the server's data.
      key={object.updatedAt}
      object={object}
      initialTab={parseObjectTab(query.tab)}
      initialStatus={status}
    />
  );
}
