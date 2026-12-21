import { redirect } from '@/i18n/navigation';
import { HOME_PATH } from '@/lib/auth-paths';

type Props = { params: Promise<{ locale: string }> };

/** "/ja" → "/ja/home" (the proxy sends signed-out users to the login page first). */
export default async function LocaleIndexPage({ params }: Props) {
  const { locale } = await params;
  redirect({ href: HOME_PATH, locale });
}
