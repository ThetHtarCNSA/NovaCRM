'use client';

import {
  type Announcements,
  closestCenter,
  DndContext,
  KeyboardSensor,
  type Modifier,
  PointerSensor,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { LIST_VIEW_LIMITS, type RecordDescribeField } from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import { buttonClass, inputClass } from '@/components/setup/styles';
import { GripIcon, XIcon } from '@/components/ui/icons';
import { localizedLabel } from '@/lib/labels';
import { moveBy } from '@/lib/list-view';
import { cn } from '@/lib/utils';

type Props = {
  /** Chosen columns in order (API names). */
  columns: string[];
  choices: readonly RecordDescribeField[];
  disabled: boolean;
  onChange: (columns: string[]) => void;
  /** A drag is under way (the dialog must not close on its Esc). */
  onDragging: (dragging: boolean) => void;
};

const iconButtonClass = cn(buttonClass, 'size-8 shrink-0 px-0');
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/** Columns of a list view: add, remove, and order by drag & drop or ↑ ↓. */
export function ColumnEditor({ columns, choices, disabled, onChange, onDragging }: Props) {
  const t = useTranslations('ListView');
  const tNav = useTranslations('NavEditor');
  const locale = useLocale();
  const id = useId();
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const label = (name: UniqueIdentifier) => {
    const field = choices.find((f) => f.apiName === name);
    return field ? localizedLabel(field, locale) : String(name);
  };
  const position = (name: UniqueIdentifier) => columns.indexOf(String(name)) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) => tNav('dragStart', { item: label(active.id) }),
    onDragOver: ({ active, over }) =>
      over ? tNav('dragOver', { item: label(active.id), position: position(over.id) }) : undefined,
    onDragEnd: ({ active, over }) =>
      tNav('dragEnd', { item: label(active.id), position: position((over ?? active).id) }),
    onDragCancel: ({ active }) => tNav('dragCancel', { item: label(active.id) }),
  };
  const addable = choices.filter((f) => !columns.includes(f.apiName));

  return (
    <div className="flex flex-col gap-2">
      <DndContext
        id={id}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[verticalOnly]}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: tNav('dragInstructions') },
        }}
        onDragStart={() => onDragging(true)}
        onDragCancel={() => onDragging(false)}
        onDragEnd={({ active, over }) => {
          onDragging(false);
          if (!over || over.id === active.id) return;
          onChange(arrayMove(columns, position(active.id) - 1, position(over.id) - 1));
        }}
      >
        <SortableContext items={columns} strategy={verticalListSortingStrategy} disabled={disabled}>
          <ol className="m-0 flex list-none flex-col gap-1.5 p-0" data-testid="view-columns">
            {columns.map((name, index) => (
              <ColumnRow
                key={name}
                name={name}
                label={label(name)}
                first={index === 0}
                last={index === columns.length - 1}
                removable={columns.length > 1}
                disabled={disabled}
                onMove={(delta) => onChange(moveBy(columns, index, delta))}
                onRemove={() => onChange(columns.filter((c) => c !== name))}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <select
        className={inputClass}
        value=""
        aria-label={t('addColumn')}
        disabled={disabled || addable.length === 0 || columns.length >= LIST_VIEW_LIMITS.maxColumns}
        onChange={(e) => e.target.value && onChange([...columns, e.target.value])}
      >
        <option value="">+ {t('addColumn')}</option>
        {addable.map((f) => (
          <option key={f.apiName} value={f.apiName}>
            {localizedLabel(f, locale)}
          </option>
        ))}
      </select>
    </div>
  );
}

type RowProps = {
  name: string;
  label: string;
  first: boolean;
  last: boolean;
  removable: boolean;
  disabled: boolean;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
};

function ColumnRow({ name, label, first, last, removable, disabled, onMove, onRemove }: RowProps) {
  const t = useTranslations('NavEditor');
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: name });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-testid={`view-column-${name}`}
      className={cn(
        'flex items-center gap-1.5 rounded-md border border-[#E5E5E5] bg-white px-2 py-1',
        isDragging && 'relative z-10 border-primary shadow-md',
      )}
    >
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
      <span className="min-w-0 flex-1 text-sm break-words">{label}</span>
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
        disabled={disabled || !removable}
        aria-label={t('remove', { item: label })}
        onClick={onRemove}
      >
        <XIcon className="size-4" />
      </button>
    </li>
  );
}
