import { useTranslations } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import { use } from 'react';
import { Link } from '@/i18n/navigation';

type Props = { params: Promise<{ locale: string }> };

export default function HomePage({ params }: Props) {
  const { locale } = use(params);
  setRequestLocale(locale);
  const t = useTranslations('Home');
  const otherLocale = locale === 'ja' ? 'en' : 'ja';

  return (
    <main className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between bg-primary px-6 py-3 text-primary-foreground">
        <span className="text-lg font-bold">NovaCRM</span>
        <Link href="/" locale={otherLocale} className="text-sm underline-offset-4 hover:underline">
          {t('switchLanguage')}
        </Link>
      </header>
      <section className="mx-auto mt-16 w-full max-w-2xl rounded-lg border border-border bg-card p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-primary">{t('heading')}</h1>
        <p className="mt-2 text-muted-foreground">{t('lead')}</p>
      </section>
    </main>
  );
}
