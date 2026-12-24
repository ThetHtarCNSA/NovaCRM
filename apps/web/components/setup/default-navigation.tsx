'use client';

import type { DefaultNavigation as DefaultNavigationData } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { NavItemsEditor } from '@/components/navigation/nav-items-editor';
import { Switch } from '@/components/ui/switch';
import { useRouter } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import { defaultNavigationBody } from '@/lib/navigation-edit';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';
import { StatusMessage, type Status } from './status-message';
import { buttonClass, cardClass, primaryButtonClass } from './styles';

/** Setup > Navigation: the tenant's default tabs and the personalization switch. */
export function DefaultNavigation({ initial }: { initial: DefaultNavigationData }) {
  const t = useTranslations('SetupNavigation');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const router = useRouter();
  const switchId = useId();
  const [saved, setSaved] = useState(initial);
  const [edited, setEdited] = useState(initial);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);

  const body = defaultNavigationBody(edited.tabs, edited.allowPersonalization);
  const dirty =
    JSON.stringify(body) !==
    JSON.stringify(defaultNavigationBody(saved.tabs, saved.allowPersonalization));
  useUnsavedChangesGuard(dirty, t('discardConfirm'));

  function change(patch: Partial<DefaultNavigationData>) {
    setStatus(null);
    setEdited((current) => ({ ...current, ...patch }));
  }

  async function save() {
    setPending(true);
    setStatus(null);
    const result = await apiRequest<DefaultNavigationData>('PUT', '/navigation/default', {
      locale,
      body,
    });
    setPending(false);
    if (result.ok) {
      setSaved(result.data);
      setEdited(result.data);
      setStatus({ kind: 'success', text: t('saved') });
      // The tab bar of this page follows.
      router.refresh();
    } else {
      setStatus({
        kind: 'error',
        text:
          result.error.code === 'NETWORK'
            ? tCommon('networkError')
            : (result.error.message ?? tCommon('unknownError')),
      });
    }
  }

  return (
    <>
      <section className={`${cardClass} px-5 py-4`}>
        <h1 className="m-0 text-xl font-bold">{t('pageTitle')}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">{t('description')}</p>
      </section>

      <StatusMessage status={status} />

      <section className={`${cardClass} flex items-start gap-3 px-5 py-4`}>
        <Switch
          id={switchId}
          className="mt-0.5"
          checked={edited.allowPersonalization}
          disabled={pending}
          aria-describedby={`${switchId}-hint`}
          onCheckedChange={(allowPersonalization) => change({ allowPersonalization })}
        />
        <div>
          <label htmlFor={switchId} className="text-sm font-semibold">
            {t('allow')}
          </label>
          <p id={`${switchId}-hint`} className="mt-1 text-[13px] text-muted-foreground">
            {t('allowHint')}
          </p>
        </div>
      </section>

      <section className={`${cardClass} flex flex-col gap-3 px-5 py-4`}>
        <h2 className="m-0 text-base font-bold">{t('defaultItems')}</h2>
        <NavItemsEditor
          tabs={edited.tabs}
          disabled={pending}
          onChange={(tabs) => change({ tabs })}
        />
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E5E5E5] pt-3">
          {dirty && <span className="mr-auto text-[13px] text-[#92400E]">{t('unsaved')}</span>}
          <button
            type="button"
            className={buttonClass}
            disabled={!dirty || pending}
            onClick={() => change(saved)}
          >
            {tCommon('cancel')}
          </button>
          <button
            type="button"
            className={primaryButtonClass}
            disabled={!dirty || pending}
            onClick={save}
          >
            {pending ? tCommon('saving') : tCommon('save')}
          </button>
        </div>
      </section>
    </>
  );
}
