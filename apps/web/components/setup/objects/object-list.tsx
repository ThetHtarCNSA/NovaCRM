import type { ObjectSummary } from '@novacrm/shared';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { SETUP_OBJECTS_PATH } from '@/lib/auth-paths';
import { localizedLabel } from '@/lib/labels';
import { cardClass, primaryButtonClass, tableClass } from '../styles';
import { StatusMessage } from '../status-message';

type Props = {
  objects: ObjectSummary[];
  /** Label of the object just deleted (shown as a success message). */
  deletedLabel: string | null;
};

const badgeClass = 'rounded-full px-2 py-0.5 text-xs';

/** Object Manager list (prototype): label, API name, type, deployment status, field count. */
export async function ObjectList({ objects, deletedLabel }: Props) {
  const t = await getTranslations('ObjectManager');
  const ts = await getTranslations('ObjectSettings');
  const locale = await getLocale();

  return (
    <>
      <section className={`${cardClass} flex flex-wrap items-center gap-3 px-5 py-4`}>
        <div className="flex-[1_1_300px]">
          <h1 className="m-0 text-xl font-bold">{t('pageTitle')}</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">{t('description')}</p>
        </div>
        <Link href={`${SETUP_OBJECTS_PATH}/new`} className={primaryButtonClass}>
          + {t('newObject')}
        </Link>
      </section>

      <StatusMessage
        status={
          deletedLabel ? { kind: 'success', text: t('deleted', { label: deletedLabel }) } : null
        }
      />

      <section className={`${cardClass} overflow-x-auto`}>
        <table className={`${tableClass} min-w-[620px]`} data-testid="objects-table">
          <thead>
            <tr>
              <th scope="col" className="w-[26%]">
                {t('label')}
              </th>
              <th scope="col" className="w-[26%]">
                {t('apiName')}
              </th>
              <th scope="col" className="w-[16%]">
                {t('kind')}
              </th>
              <th scope="col" className="w-[16%]">
                {t('deploymentStatus')}
              </th>
              <th scope="col" className="w-[16%]">
                {t('fieldCount')}
              </th>
            </tr>
          </thead>
          <tbody>
            {objects.length === 0 && (
              <tr>
                <td colSpan={5} className="text-center text-muted-foreground">
                  {t('noObjects')}
                </td>
              </tr>
            )}
            {objects.map((o) => (
              <tr key={o.id} data-testid={`object-row-${o.apiName}`}>
                <th scope="row">
                  <Link
                    href={`${SETUP_OBJECTS_PATH}/${encodeURIComponent(o.apiName)}`}
                    className="font-semibold text-primary hover:underline"
                  >
                    {localizedLabel(o, locale)}
                  </Link>
                </th>
                <td className="font-mono">{o.apiName}</td>
                <td>
                  <span
                    className={
                      o.isCustom
                        ? `${badgeClass} bg-[#E6F4F1] text-[#0F5E54]`
                        : `${badgeClass} bg-[#F3F3F3] text-[#3E3E3C]`
                    }
                  >
                    {o.isCustom ? t('custom') : t('standard')}
                  </span>
                </td>
                <td>{ts(o.deploymentStatus)}</td>
                <td>{o.fieldCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
