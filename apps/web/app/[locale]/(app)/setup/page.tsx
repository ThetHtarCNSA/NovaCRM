import { redirect } from '@/i18n/navigation';
import { SETUP_OBJECTS_PATH } from '@/lib/auth-paths';

type Props = { params: Promise<{ locale: string }> };

/** /setup opens the first Setup page (Object Manager, as in the prototype). */
export default async function SetupIndexPage({ params }: Props) {
  const { locale } = await params;
  return redirect({ href: SETUP_OBJECTS_PATH, locale });
}
