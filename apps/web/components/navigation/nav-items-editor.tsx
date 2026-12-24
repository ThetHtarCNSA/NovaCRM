'use client';

import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  type Modifier,
  PointerSensor,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { NAV_LABEL_MAX_LENGTH, type NavigationTab } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { buttonClass, inputClass, labelClass } from '@/components/setup/styles';
import { GripIcon, PencilIcon, XIcon } from '@/components/ui/icons';
import {
  hiddenTabs,
  moveTabBy,
  moveTabTo,
  navTabLabel,
  renameTab,
  setTabHidden,
  shownTabs,
} from '@/lib/navigation-edit';
import { cn } from '@/lib/utils';

type Props = {
  tabs: NavigationTab[];
  onChange: (tabs: NavigationTab[]) => void;
  /** Personal navigation only: the user's own names (ja / en). */
  renamable?: boolean;
  disabled?: boolean;
  /** A drag is under way (the dialog must not close on its Esc). */
  onDragging?: (dragging: boolean) => void;
};

const iconButtonClass = cn(buttonClass, 'size-8 shrink-0 px-0');

const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/**
 * The list of navigation items: drag & drop (mouse, touch, or keyboard on the
 * handle), ↑ ↓, remove, rename, and 「項目を追加」 with the hidden objects.
 */
export function NavItemsEditor({
  tabs,
  onChange,
  renamable = false,
  disabled = false,
  onDragging,
}: Props) {
  const t = useTranslations('NavEditor');
  const tNav = useTranslations('Nav');
  const locale = useLocale();
  const id = useId();
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const shown = shownTabs(tabs);
  const hidden = hiddenTabs(tabs);

  const names = (itemId: UniqueIdentifier) => {
    const index = shown.findIndex((tab) => tab.apiName === itemId);
    return { item: index < 0 ? '' : navTabLabel(shown[index]!, locale), position: index + 1 };
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('dragStart', { item: names(active.id).item }),
    onDragOver: ({ active, over }) =>
      over
        ? t('dragOver', { item: names(active.id).item, position: names(over.id).position })
        : undefined,
    onDragEnd: ({ active, over }) =>
      t('dragEnd', {
        item: names(active.id).item,
        position: names((over ?? active).id).position,
      }),
    onDragCancel: ({ active }) => t('dragCancel', { item: names(active.id).item }),
  };

  function onDragEnd({ active, over }: DragEndEvent) {
    onDragging?.(false);
    if (over && over.id !== active.id) {
      onChange(moveTabTo(tabs, String(active.id), String(over.id)));
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5 rounded-md border border-[#E5E5E5] bg-[#F7F7F7] px-2.5 py-2 text-sm">
        <span className="flex-1">{tNav('home')}</span>
        <span className="text-xs text-muted-foreground">{t('homeFixed')}</span>
      </div>

      <DndContext
        id={id}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[verticalOnly]}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: t('dragInstructions') },
        }}
        onDragStart={() => onDragging?.(true)}
        onDragCancel={() => onDragging?.(false)}
        onDragEnd={onDragEnd}
      >
        <SortableContext
          items={shown.map((tab) => tab.apiName)}
          strategy={verticalListSortingStrategy}
          disabled={disabled}
        >
          <ol className="m-0 flex list-none flex-col gap-2 p-0" data-testid="nav-items">
            {shown.map((tab, index) => (
              <NavItemRow
                key={tab.apiName}
                tab={tab}
                first={index === 0}
                last={index === shown.length - 1}
                disabled={disabled}
                renamable={renamable}
                renaming={renaming === tab.apiName}
                onToggleRename={() =>
                  setRenaming((current) => (current === tab.apiName ? null : tab.apiName))
                }
                onMove={(delta) => onChange(moveTabBy(tabs, tab.apiName, delta))}
                onRemove={() => onChange(setTabHidden(tabs, tab.apiName, true))}
                onRename={(lang, value) =>
                  onChange(
                    renameTab(tabs, tab.apiName, {
                      ja: tab.customLabel?.ja ?? null,
                      en: tab.customLabel?.en ?? null,
                      [lang]: value,
                    }),
                  )
                }
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>

      <div>
        <button
          type="button"
          className={buttonClass}
          aria-expanded={adding}
          disabled={disabled}
          onClick={() => setAdding((open) => !open)}
        >
          + {t('add')}
        </button>
      </div>
      {adding && (
        <ul
          className="m-0 flex list-none flex-col gap-1.5 rounded-md border border-dashed border-[#C9C7C5] p-2.5"
          data-testid="nav-addable"
        >
          {hidden.length === 0 && (
            <li className="text-[13px] text-muted-foreground">{t('nothingToAdd')}</li>
          )}
          {hidden.map((tab) => {
            const label = navTabLabel(tab, locale);
            return (
              <li key={tab.apiName} className="flex items-center gap-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  {label}
                  {tab.inDevelopment && <InDevelopment />}
                </span>
                <button
                  type="button"
                  className={cn(buttonClass, 'h-8')}
                  disabled={disabled}
                  aria-label={t('addItem', { item: label })}
                  onClick={() => onChange(setTabHidden(tabs, tab.apiName, false))}
                >
                  {t('addButton')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function InDevelopment() {
  const t = useTranslations('Nav');
  return <span className="ml-1.5 text-xs text-[#92400E]">({t('devBadge')})</span>;
}

type RowProps = {
  tab: NavigationTab;
  first: boolean;
  last: boolean;
  disabled: boolean;
  renamable: boolean;
  renaming: boolean;
  onToggleRename: () => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  onRename: (lang: 'ja' | 'en', value: string) => void;
};

function NavItemRow({
  tab,
  first,
  last,
  disabled,
  renamable,
  renaming,
  onToggleRename,
  onMove,
  onRemove,
  onRename,
}: RowProps) {
  const t = useTranslations('NavEditor');
  const locale = useLocale();
  const ids = useId();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: tab.apiName });
  const label = navTabLabel(tab, locale);
  const objectLabel = locale === 'en' ? tab.pluralEn : tab.pluralJa;

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-testid={`nav-item-${tab.apiName}`}
      className={cn(
        'rounded-md border border-[#E5E5E5] bg-white px-2.5 py-2',
        isDragging && 'relative z-10 border-primary shadow-md',
      )}
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          disabled={disabled}
          aria-label={t('drag', { item: label })}
          className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <GripIcon className="size-4" />
        </button>
        <span className="min-w-0 flex-1 text-sm break-words">
          {label}
          {tab.inDevelopment && <InDevelopment />}
          {label !== objectLabel && (
            <span className="ml-1.5 text-xs text-muted-foreground">{objectLabel}</span>
          )}
        </span>
        {renamable && (
          <button
            type="button"
            className={iconButtonClass}
            disabled={disabled}
            aria-expanded={renaming}
            aria-label={t('rename', { item: label })}
            onClick={onToggleRename}
          >
            <PencilIcon className="size-4" />
          </button>
        )}
        <button
          type="button"
          className={iconButtonClass}
          disabled={disabled || first}
          aria-label={t('moveUp', { item: label })}
          onClick={() => onMove(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          className={iconButtonClass}
          disabled={disabled || last}
          aria-label={t('moveDown', { item: label })}
          onClick={() => onMove(1)}
        >
          ↓
        </button>
        <button
          type="button"
          className={iconButtonClass}
          disabled={disabled}
          aria-label={t('remove', { item: label })}
          onClick={onRemove}
        >
          <XIcon className="size-4" />
        </button>
      </div>
      {renaming && (
        <div className="mt-2 grid grid-cols-1 gap-2.5 border-t border-[#E5E5E5] pt-2 sm:grid-cols-2">
          {(['ja', 'en'] as const).map((lang) => (
            <div key={lang} className={labelClass}>
              <label htmlFor={`${ids}-${lang}`}>
                {t(lang === 'ja' ? 'customLabelJa' : 'customLabelEn')}
              </label>
              <input
                id={`${ids}-${lang}`}
                className={inputClass}
                value={tab.customLabel?.[lang] ?? ''}
                placeholder={lang === 'ja' ? tab.pluralJa : tab.pluralEn}
                maxLength={NAV_LABEL_MAX_LENGTH}
                disabled={disabled}
                autoComplete="off"
                onChange={(e) => onRename(lang, e.target.value)}
              />
            </div>
          ))}
          <p className="m-0 text-xs text-muted-foreground sm:col-span-2">{t('renameHint')}</p>
        </div>
      )}
    </li>
  );
}
