import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { FieldDetailView } from '@/components/setup/fields/field-detail-view';
import { localizedLabel } from '@/lib/labels';
import { loadField, loadObjects } from '@/lib/load-field';
import { loadObject } from '@/lib/load-object';
import { requireAdmin } from '@/lib/require-admin';

type Props = {
  params: Promise<{ locale: string; apiName: string; fieldApiName: string }>;
  searchParams: Promise<{ status?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, apiName, fieldApiName } = await params;
  const t = await getTranslations({ locale, namespace: 'FieldDetail' });
  const field = await loadField(apiName, fieldApiName, locale);
  return { title: `${localizedLabel(field, locale)} | ${t('pageLabel')} | NovaCRM` };
}

/** Setup > Object Manager > object > one field: every setting + field-level security. */
export default async function FieldPage({ params, searchParams }: Props) {
  const { locale, apiName, fieldApiName } = await params;
  setRequestLocale(locale);
  await requireAdmin(locale);

  const [object, objects, field, query, t] = await Promise.all([
    loadObject(apiName, locale),
    loadObjects(locale),
    loadField(apiName, fieldApiName, locale),
    searchParams,
    getTranslations({ locale, namespace: 'FieldWizard' }),
  ]);
  const label = localizedLabel(field, locale);
  const status =
    query.status === 'created'
      ? { kind: 'success' as const, text: t('created', { label }) }
      : query.status === 'saved'
        ? { kind: 'success' as const, text: t('saved', { label }) }
        : null;

  return <FieldDetailView object={object} objects={objects} field={field} initialStatus={status} />;
}
