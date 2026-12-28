'use client';

import {
  type Announcements,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  KANBAN_BLANK,
  type KanbanColumn,
  type KanbanResponse,
  type RecordDescribeField,
  type RecordDetail,
  type RecordObjectDescribe,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { smallButtonClass } from '@/components/setup/styles';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Link } from '@/i18n/navigation';
import { apiRequest } from '@/lib/api-error';
import { addCards, findCard, KANBAN_CARD_FIELDS, kanbanQuery, moveCard } from '@/lib/kanban';
import { localizedLabel } from '@/lib/labels';
import { type ListState, recordPath } from '@/lib/record-list';
import { cn } from '@/lib/utils';
import { RecordCell } from '../record-cell';

type Props = {
  describe: RecordObjectDescribe;
  state: ListState;
  initial: KanbanResponse;
  /** The view's columns: the first ones are shown on the cards. */
  columns: RecordDescribeField[];
  onError: (message: string | null) => void;
};

/**
 * Kanban board: a column per picklist value. Dropping a card on another column
 * (or its 「移動」 menu: keyboard, phones) updates the record like any edit;
 * when the API refuses it, the card goes back and the reason is shown.
 */
export function KanbanBoard({ describe, state, initial, columns, onError }: Props) {
  const t = useTranslations('Kanban');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const dndId = useId();
  const [board, setBoard] = useState(initial);
  const [loaded, setLoaded] = useState(initial);
  // New data from the server (search, another view, a saved form).
  if (loaded !== initial) {
    setLoaded(initial);
    setBoard(initial);
  }
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [dragged, setDragged] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState<string | null>(null);
  const sensors = useSensors(
    // A click on a link of the card is not a drag; on touch, press first (scrolling stays possible).
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  const group = describe.fields.find((f) => f.apiName === board.groupBy);
  const sumField = describe.fields.find((f) => f.apiName === board.sumField) ?? null;
  const movable = describe.permissions.edit && group?.readOnly === false;
  const cardFields = columns
    .filter((f) => !f.isNameField && f.apiName !== board.groupBy)
    .slice(0, KANBAN_CARD_FIELDS);
  const options = { sumField, locale: locale === 'en' ? 'en' : 'ja' } as const;
  const path = `/records/${encodeURIComponent(describe.apiName)}`;
  const label = (column: KanbanColumn) =>
    column.value === KANBAN_BLANK ? t('blank') : localizedLabel(column, locale);
  const failure = (error: { code: string; message: string | null }) =>
    error.code === 'NETWORK' ? tCommon('networkError') : (error.message ?? tCommon('unknownError'));

  async function move(id: string, target: string) {
    const found = findCard(board, id);
    if (!found || found.place.column === target || saving.has(id) || !movable) return;
    onError(null);
    setSaving((s) => new Set(s).add(id));
    setBoard((b) => moveCard(b, id, { column: target, index: 0 }, options));
    const result = await apiRequest<RecordDetail>(
      'PATCH',
      `${path}/${encodeURIComponent(id)}?locale=${encodeURIComponent(locale)}`,
      { locale, body: { data: { [board.groupBy]: target === KANBAN_BLANK ? null : target } } },
    );
    setSaving((s) => new Set([...s].filter((x) => x !== id)));
    if (result.ok) {
      setBoard((b) => {
        const now = findCard(b, id);
        return now ? moveCard(b, id, now.place, { ...options, record: result.data }) : b;
      });
      return;
    }
    // Only this card goes back: others may have been moved meanwhile.
    setBoard((b) => moveCard(b, id, found.place, options));
    const reason = Object.values(result.error.fieldErrors).join(' ') || failure(result.error);
    onError(t('moveFailed', { name: found.record.name, reason }));
  }

  async function loadMore(column: KanbanColumn) {
    if (!column.nextCursor || loadingMore) return;
    setLoadingMore(column.value);
    const query = kanbanQuery({ ...state, group: board.groupBy, sum: board.sumField }, locale, {
      column: column.value,
      cursor: column.nextCursor,
    });
    const result = await apiRequest<KanbanResponse>('GET', `${path}/kanban?${query}`, { locale });
    setLoadingMore(null);
    if (!result.ok) return onError(failure(result.error));
    const more = result.data.columns[0];
    if (more) setBoard((b) => addCards(b, more));
  }

  const active = dragged === null ? null : findCard(board, dragged);
  // Without these, dnd-kit reads English texts with record ids to screen readers.
  const names = (id: unknown, target: unknown) => ({
    name: findCard(board, String(id))?.record.name ?? '',
    column: board.columns.filter((c) => c.value === target).map(label)[0] ?? '',
  });
  const announcements: Announcements = {
    onDragStart: ({ active: card }) => t('dragStart', names(card.id, null)),
    onDragOver: ({ active: card, over }) =>
      over ? t('dragOver', names(card.id, over.data.current?.value)) : undefined,
    onDragEnd: ({ active: card, over }) =>
      over
        ? t('dragEnd', names(card.id, over.data.current?.value))
        : t('dragCancel', names(card.id, null)),
    onDragCancel: ({ active: card }) => t('dragCancel', names(card.id, null)),
  };
  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: t('dragInstructions') },
      }}
      onDragStart={({ active: card }) => setDragged(String(card.id))}
      onDragCancel={() => setDragged(null)}
      onDragEnd={({ active: card, over }: DragEndEvent) => {
        setDragged(null);
        if (over) void move(String(card.id), String(over.data.current?.value ?? ''));
      }}
    >
      <div className="flex items-start gap-3 overflow-x-auto pb-3" data-testid="kanban-board">
        {board.columns.map((column) => (
          <Column key={column.value} column={column} label={label(column)}>
            {column.records.map((record) => (
              <Card
                key={record.id}
                objectApiName={describe.apiName}
                record={record}
                fields={cardFields}
                saving={saving.has(record.id)}
                movable={movable}
                targets={board.columns
                  .filter((c) => c.value !== column.value)
                  .map((c) => ({ value: c.value, label: label(c) }))}
                onMove={(target) => void move(record.id, target)}
              />
            ))}
            {column.nextCursor && (
              <li>
                <button
                  type="button"
                  className={cn(smallButtonClass, 'w-full justify-center')}
                  disabled={loadingMore !== null}
                  onClick={() => void loadMore(column)}
                >
                  {loadingMore === column.value ? t('loading') : t('more')}
                </button>
              </li>
            )}
          </Column>
        ))}
      </div>
      <DragOverlay>
        {active && (
          <div className="rounded-md border border-primary bg-white p-2.5 text-sm font-semibold shadow-lg">
            {active.record.name}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function Column({
  column,
  label,
  children,
}: {
  column: KanbanColumn;
  label: string;
  children: React.ReactNode;
}) {
  const t = useTranslations('Kanban');
  // The blank column's value is '': not a valid id on its own.
  const { setNodeRef, isOver } = useDroppable({
    id: `column:${column.value}`,
    data: { value: column.value },
  });
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      data-testid={`kanban-column-${column.value}`}
      className={cn(
        'flex w-[260px] shrink-0 flex-col gap-2 rounded-lg border border-[#DDDBDA] bg-[#F3F3F3] p-2.5',
        isOver && 'border-primary bg-[#E8F1FB]',
      )}
    >
      <header>
        <h2 className="m-0 flex items-center gap-1.5 text-sm font-bold">
          <span className="min-w-0 truncate">{label}</span>
          {!column.isActive && (
            <span className="shrink-0 text-xs font-normal text-[#92400E]">{t('inactive')}</span>
          )}
          <span
            className="ml-auto shrink-0 text-xs font-normal text-[#5C5C5C]"
            data-testid="kanban-count"
          >
            {t('count', { count: column.count })}
          </span>
        </h2>
        {column.sumDisplay !== null && (
          <p className="m-0 mt-0.5 text-[13px] text-[#3E3E3C]" data-testid="kanban-sum">
            {column.sumDisplay}
          </p>
        )}
      </header>
      <ul className="m-0 flex min-h-16 list-none flex-col gap-2 p-0">{children}</ul>
    </section>
  );
}

type CardProps = {
  objectApiName: string;
  record: RecordDetail;
  fields: RecordDescribeField[];
  saving: boolean;
  movable: boolean;
  targets: { value: string; label: string }[];
  onMove: (column: string) => void;
};

function Card({ objectApiName, record, fields, saving, movable, targets, onMove }: CardProps) {
  const t = useTranslations('Kanban');
  const locale = useLocale();
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: record.id,
    disabled: !movable || saving,
  });
  return (
    <li
      ref={setNodeRef}
      {...listeners}
      aria-busy={saving}
      data-testid="kanban-card"
      className={cn(
        'rounded-md border border-[#DDDBDA] bg-white p-2.5 text-[13px]',
        movable && 'cursor-grab',
        (isDragging || saving) && 'opacity-50',
      )}
    >
      <div className="flex items-start gap-1.5">
        <Link
          href={recordPath(objectApiName, record.id)}
          draggable={false}
          className="min-w-0 flex-1 text-sm font-semibold break-words text-primary hover:underline"
        >
          {record.name}
        </Link>
        {movable && (
          <DropdownMenu>
            <DropdownMenuTrigger
              className={smallButtonClass}
              disabled={saving}
              aria-label={t('moveCard', { name: record.name })}
            >
              {t('move')}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {targets.map((target) => (
                <DropdownMenuItem key={target.value} onSelect={() => onMove(target.value)}>
                  {target.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <dl className="m-0 mt-1 grid gap-0.5">
        {fields.map((field) =>
          record.fields[field.apiName]?.display ? (
            <div key={field.apiName} className="flex gap-1.5">
              <dt className="shrink-0 text-[#5C5C5C]">{localizedLabel(field, locale)}</dt>
              <dd className="m-0 min-w-0 truncate">
                <RecordCell objectApiName={objectApiName} record={record} field={field} />
              </dd>
            </div>
          ) : null,
        )}
      </dl>
    </li>
  );
}
