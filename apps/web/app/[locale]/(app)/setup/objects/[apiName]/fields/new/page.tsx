import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { FieldWizard } from '@/components/setup/fields/field-wizard';
import { localizedLabel } from '@/lib/labels';
import { loadWizardData } from '@/lib/load-field';
import { loadObject } from '@/lib/load-object';
import { requireAdmin } from '@/lib/require-admin';

type Props = {
  params: Promise<{ locale: string; apiName: string }>;
  searchParams: Promise<{ created?: string | string[]; saved?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, apiName } = await params;
  const t = await getTranslations({ locale, namespace: 'FieldWizard' });
  const object = await loadObject(apiName, locale);
  return { title: `${t('newTitle')}: ${localizedLabel(object, locale)} | NovaCRM` };
}

/** Setup > Object Manager > object > New Custom Field (4-step wizard). */
export default async function NewFieldPage({ params, searchParams }: Props) {
  const { locale, apiName } = await params;
  setRequestLocale(locale);
  await requireAdmin(locale);

  const [data, query, t] = await Promise.all([
    loadWizardData(apiName, locale),
    searchParams,
    getTranslations({ locale, namespace: 'FieldWizard' }),
  ]);
  // Save & New: the field just saved.
  const created = typeof query.created === 'string' ? query.created : null;
  const saved = typeof query.saved === 'string' ? query.saved : null;
  const status = created
    ? { kind: 'success' as const, text: t('created', { label: created }) }
    : saved
      ? { kind: 'success' as const, text: t('saved', { label: saved }) }
      : null;

  return (
    <FieldWizard
      // Save & New starts a fresh wizard with the object's new fields.
      key={`${created ?? ''}|${saved ?? ''}|${data.object.fields.length}`}
      {...data}
      field={null}
      initialStatus={status}
    />
  );
}
