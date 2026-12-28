'use client';

import type { ListView, RecordObjectDescribe } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import {
  buttonClass,
  dangerButtonClass,
  inputClass,
  labelClass,
  primaryButtonClass,
} from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { CheckIcon, ChevronDownIcon, GearIcon } from '@/components/ui/icons';
import { Link, useRouter } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import { localizedPlural } from '@/lib/labels';
import {
  BUILT_IN_LIST_VIEWS,
  BUILT_IN_VIEW_LABELS,
  type CurrentListView,
  viewState,
} from '@/lib/list-view';
import { listHref, type ListState, listViewsPath } from '@/lib/record-list';
import { cn } from '@/lib/utils';
import { ListViewDialog } from './list-view-dialog';

type Props = {
  describe: RecordObjectDescribe;
  state: ListState;
  views: ListView[];
  current: CurrentListView;
  onMessage: (text: string) => void;
};

/** The view selector of a list page, and the ⚙ menu: new, edit, rename, delete. */
export function ListViewMenu({ describe, state, views, current, onMessage }: Props) {
  const t = useTranslations('ListView');
  const locale = useLocale();
  const router = useRouter();
  const [open, setOpen] = useState<'new' | 'edit' | 'rename' | 'delete' | null>(null);
  const plural = localizedPlural(describe, locale);
  const groups = [
    {
      key: 'standard',
      label: t('groupStandard'),
      items: BUILT_IN_LIST_VIEWS.map((key) => ({
        key: key as string,
        name: t(BUILT_IN_VIEW_LABELS[key], { plural }),
        needsFix: false,
      })),
    },
    { key: 'mine', label: t('groupMine'), items: views.filter((v) => !v.shared).map(item) },
    { key: 'shared', label: t('groupShared'), items: views.filter((v) => v.shared).map(item) },
  ].filter((g) => g.items.length > 0);
  const name = groups.flatMap((g) => g.items).find((i) => i.key === current.key)?.name;
  const editable = current.view?.editable === true;

  function saved(view: ListView) {
    setOpen(null);
    onMessage(t('saved', { name: view.name }));
    if (view.id === current.key) router.refresh();
    else router.push(listHref(describe.apiName, viewState(state, view.id)));
  }

  return (
    <div className="flex items-center gap-1.5">
      <DropdownMenu>
        <DropdownMenuTrigger
          className="-ml-1.5 flex max-w-80 items-center gap-1 rounded px-1.5 py-0.5 text-sm font-semibold text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          data-testid="list-view-selector"
        >
          <span className="sr-only">{t('select')}</span>
          <span className="truncate">{name}</span>
          <ChevronDownIcon className="size-4 shrink-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-w-96">
          {groups.map((group) => (
            <div key={group.key} role="group" aria-label={group.label}>
              <p className="m-0 px-2 pt-2 pb-1 text-xs text-muted-foreground" aria-hidden="true">
                {group.label}
              </p>
              {group.items.map((view) => (
                <DropdownMenuItem key={view.key} asChild>
                  <Link
                    href={listHref(describe.apiName, viewState(state, view.key))}
                    aria-current={view.key === current.key ? 'true' : undefined}
                  >
                    <CheckIcon className={cn(view.key !== current.key && 'invisible')} />
                    <span className="truncate">{view.name}</span>
                    {view.needsFix && <NeedsFix />}
                  </Link>
                </DropdownMenuItem>
              ))}
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {current.view?.status === 'needs_fix' && <NeedsFix />}
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t('settings')}
          title={t('settings')}
          data-testid="list-view-settings"
          className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <GearIcon className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => setOpen('new')}>{t('new')}</DropdownMenuItem>
          {(['edit', 'rename', 'delete'] as const).map((action) => (
            <DropdownMenuItem key={action} disabled={!editable} onSelect={() => setOpen(action)}>
              {t(action)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {(open === 'new' || (open === 'edit' && current.view)) && (
        <ListViewDialog
          describe={describe}
          view={open === 'new' ? null : current.view}
          onClose={() => setOpen(null)}
          onSaved={saved}
        />
      )}
      {open === 'rename' && current.view && (
        <RenameDialog
          path={listViewsPath(describe.apiName, current.view.id)}
          view={current.view}
          onClose={() => setOpen(null)}
          onSaved={saved}
        />
      )}
      {open === 'delete' && current.view && (
        <DeleteDialog
          path={listViewsPath(describe.apiName, current.view.id)}
          view={current.view}
          onClose={() => setOpen(null)}
          onDeleted={() => {
            setOpen(null);
            onMessage(t('deleted', { name: current.view!.name }));
            router.push(listHref(describe.apiName, viewState(state, 'all')));
          }}
        />
      )}
    </div>
  );
}

const item = (view: ListView) => ({
  key: view.id,
  name: view.name,
  needsFix: view.status === 'needs_fix',
});

export function NeedsFix() {
  const t = useTranslations('ListView');
  return (
    <span className="ml-1 shrink-0 rounded bg-[#FEF3C7] px-1.5 py-0.5 text-xs font-semibold text-[#92400E]">
      {t('needsFix')}
    </span>
  );
}

type SmallDialogProps = { path: string; view: ListView; onClose: () => void };

function RenameDialog({
  path,
  view,
  onClose,
  onSaved,
}: SmallDialogProps & { onSaved: (view: ListView) => void }) {
  const t = useTranslations('ListView');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const id = useId();
  const [name, setName] = useState(view.name);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || name.trim() === '') return;
    setPending(true);
    const result = await apiRequest<ListView>('PATCH', path, { locale, body: { name } });
    setPending(false);
    if (result.ok) return onSaved(result.data);
    setError(result.error.message ?? tCommon('networkError'));
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
        <form onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t('renameTitle')}</DialogTitle>
            <DialogDescription className="sr-only">{t('renameTitle')}</DialogDescription>
          </DialogHeader>
          <div className={labelClass}>
            <label htmlFor={id}>{t('name')}</label>
            <input
              id={id}
              className={inputClass}
              value={name}
              maxLength={80}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
            />
            {error && (
              <p role="alert" className="m-0 text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <button type="button" className={buttonClass} disabled={pending} onClick={onClose}>
              {tCommon('cancel')}
            </button>
            <button
              type="submit"
              className={primaryButtonClass}
              disabled={pending || name.trim() === ''}
            >
              {pending ? tCommon('saving') : tCommon('save')}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  path,
  view,
  onClose,
  onDeleted,
}: SmallDialogProps & { onDeleted: () => void }) {
  const t = useTranslations('ListView');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function remove() {
    setPending(true);
    const result = await apiRequest<null>('DELETE', path, { locale });
    setPending(false);
    if (result.ok) return onDeleted();
    setError(result.error.message ?? tCommon('networkError'));
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('deleteTitle')}</DialogTitle>
          <DialogDescription>
            {t(view.shared ? 'deleteSharedConfirm' : 'deleteConfirm', { name: view.name })}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="m-0 text-[13px] text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <button type="button" className={buttonClass} disabled={pending} onClick={onClose}>
            {tCommon('cancel')}
          </button>
          <button type="button" className={dangerButtonClass} disabled={pending} onClick={remove}>
            {t('delete')}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
