import type { RecentRecordsResponse } from '@novacrm/shared';
import { getLocale, getTranslations } from 'next-intl/server';
import { cardClass } from '@/components/setup/styles';
import { Link } from '@/i18n/navigation';
import { recentOptions } from '@/lib/global-search';
import { localizedLabel } from '@/lib/labels';

/** Home: 最近使ったデータ, the records the user opened last. */
export async function RecentRecords({ recent }: { recent: RecentRecordsResponse }) {
  const t = await getTranslations('Home');
  const locale = await getLocale();
  const records = recentOptions(recent);
  return (
    <section
      className={`${cardClass} flex flex-col gap-2 px-5 py-4`}
      aria-labelledby="recent-heading"
      data-testid="recent-records"
    >
      <h2 id="recent-heading" className="m-0 text-base font-bold">
        {t('recent')}
      </h2>
      {records.length === 0 ? (
        <p className="m-0 text-[13px] text-[#5C5C5C]">{t('noRecent')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
          {records.map((r) => (
            <li key={r.id} className="flex justify-between gap-2">
              <Link
                href={r.href}
                prefetch={false}
                className="min-w-0 truncate text-primary hover:underline"
              >
                {r.name}
              </Link>
              <span className="shrink-0 text-[#5C5C5C]">{localizedLabel(r.object, locale)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
