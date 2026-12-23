import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { FieldWizard } from '@/components/setup/fields/field-wizard';
import { localizedLabel } from '@/lib/labels';
import { loadField, loadWizardData } from '@/lib/load-field';
import { requireAdmin } from '@/lib/require-admin';

type Props = { params: Promise<{ locale: string; apiName: string; fieldApiName: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, apiName, fieldApiName } = await params;
  const t = await getTranslations({ locale, namespace: 'FieldWizard' });
  const field = await loadField(apiName, fieldApiName, locale);
  return {
    title: `${field.isCustom ? t('editTitle') : t('editStandardTitle')}: ${localizedLabel(field, locale)} | NovaCRM`,
  };
}

/** Setup > Object Manager > object > field > Edit: the wizard from step 2, type locked. */
export default async function EditFieldPage({ params }: Props) {
  const { locale, apiName, fieldApiName } = await params;
  setRequestLocale(locale);
  await requireAdmin(locale);
  const [data, field] = await Promise.all([
    loadWizardData(apiName, locale),
    loadField(apiName, fieldApiName, locale),
  ]);
  return <FieldWizard {...data} field={field} initialStatus={null} />;
}
