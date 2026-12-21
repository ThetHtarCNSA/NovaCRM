import type { ProfileObjectPermissions, ProfileSummary } from '@novacrm/shared';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { PermissionMatrix } from '@/components/setup/permission-matrix';
import { defaultPermissionProfile } from '@/lib/labels';
import { requireAdmin } from '@/lib/require-admin';
import { apiGet } from '@/lib/server-api';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Permissions' });
  return { title: `${t('pageTitle')} | NovaCRM` };
}

/** Setup > Roles & permissions (admin only: checked by the setup layout and by the API). */
export default async function PermissionsPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireAdmin(locale);

  const profiles = await apiGet<ProfileSummary[]>('/profiles', locale);
  const first = defaultPermissionProfile(profiles);
  const initial = first
    ? await apiGet<ProfileObjectPermissions>(`/profiles/${first.id}/object-permissions`, locale)
    : null;

  return <PermissionMatrix profiles={profiles} initial={initial} />;
}
