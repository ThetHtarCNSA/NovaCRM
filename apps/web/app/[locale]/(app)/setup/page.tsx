import { redirect } from '@/i18n/navigation';
import { SETUP_USERS_PATH } from '@/lib/auth-paths';

type Props = { params: Promise<{ locale: string }> };

/** /setup opens the first Setup page. */
export default async function SetupIndexPage({ params }: Props) {
  const { locale } = await params;
  return redirect({ href: SETUP_USERS_PATH, locale });
}
