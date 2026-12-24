'use client';

import type { Navigation } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { buttonClass, primaryButtonClass } from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useRouter } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import { defaultTabsFrom, navigationBody } from '@/lib/navigation-edit';
import { NavItemsEditor } from './nav-items-editor';

type Props = {
  navigation: Navigation;
  onClose: () => void;
};

/** 「ナビゲーション項目を編集」 (Salesforce "Edit nav items"): the caller's own tabs. */
export function EditNavigationDialog({ navigation, onClose }: Props) {
  const t = useTranslations('NavEditor');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const router = useRouter();
  const [tabs, setTabs] = useState(navigation.tabs);
  const [savedBody] = useState(() => JSON.stringify(navigationBody(navigation.tabs)));
  /** 「デフォルトに戻す」 was the last change: saving follows the default again. */
  const [reset, setReset] = useState(false);
  const [pending, setPending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    // Saving without a change must not detach the user from the tenant default.
    if (!reset && JSON.stringify(navigationBody(tabs)) === savedBody) return onClose();
    setPending(true);
    setError(null);
    const result = reset
      ? await apiRequest<Navigation>('DELETE', '/navigation/tabs', { locale })
      : await apiRequest<Navigation>('PUT', '/navigation/tabs', {
          locale,
          body: navigationBody(tabs),
        });
    if (result.ok) {
      router.refresh();
      onClose();
      return;
    }
    setPending(false);
    setError(
      result.error.code === 'NETWORK'
        ? tCommon('networkError')
        : (result.error.message ?? tCommon('unknownError')),
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 sm:max-w-[560px]"
        closeLabel={tCommon('close')}
        // Esc during a keyboard drag only cancels the drag.
        onEscapeKeyDown={(e) => dragging && e.preventDefault()}
      >
        <DialogHeader className="border-b border-[#E5E5E5] px-5 py-4 pr-12">
          <DialogTitle className="text-lg font-bold">{t('title')}</DialogTitle>
          <DialogDescription className="text-[13px]">{t('description')}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {error && (
            <p
              role="alert"
              className="mb-3 rounded-md bg-[#FEF2F2] px-3 py-2.5 text-[13px] text-[#B91C1C]"
            >
              {error}
            </p>
          )}
          <NavItemsEditor
            tabs={tabs}
            renamable
            disabled={pending}
            onDragging={setDragging}
            onChange={(next) => {
              setTabs(next);
              setReset(false);
            }}
          />
        </div>

        <DialogFooter className="mx-0 mb-0 rounded-b-xl border-[#E5E5E5] bg-[#FAFAF9] px-5 py-3.5">
          <button
            type="button"
            className={`${buttonClass} sm:mr-auto`}
            disabled={pending}
            onClick={() => {
              setTabs(defaultTabsFrom(tabs, navigation.defaultTabs));
              setReset(true);
            }}
          >
            {t('reset')}
          </button>
          <button type="button" className={buttonClass} disabled={pending} onClick={onClose}>
            {tCommon('cancel')}
          </button>
          <button type="button" className={primaryButtonClass} disabled={pending} onClick={save}>
            {pending ? tCommon('saving') : tCommon('save')}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
