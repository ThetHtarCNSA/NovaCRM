import type { ProfileSummary, RoleSummary, UserSummary } from '@novacrm/shared';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { UsersManager } from '@/components/setup/users-manager';
import { apiGet } from '@/lib/server-api';
import { requireAdmin } from '@/lib/require-admin';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Users' });
  return { title: `${t('pageTitle')} | NovaCRM` };
}

/** Setup > Users (admin only: checked by the setup layout and by the API). */
export default async function UsersPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  const me = await requireAdmin(locale);
  const [users, roles, profiles] = await Promise.all([
    apiGet<UserSummary[]>('/users', locale),
    apiGet<RoleSummary[]>('/roles', locale),
    apiGet<ProfileSummary[]>('/profiles', locale),
  ]);

  return (
    <UsersManager
      initialUsers={users}
      roles={roles}
      profiles={profiles}
      currentUserId={me.user.id}
    />
  );
}
