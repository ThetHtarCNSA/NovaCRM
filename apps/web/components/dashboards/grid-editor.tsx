'use client';

import {
  DndContext,
  type DragMoveEvent,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { DASHBOARD_GRID } from '@novacrm/shared';
import { useTranslations } from 'next-intl';
import { type CSSProperties, type PointerEvent, useId, useRef, useState } from 'react';
import { cardClass, smallButtonClass } from '@/components/setup/styles';
import { GripIcon, PencilIcon, XIcon } from '@/components/ui/icons';
import type { ComponentForm } from '@/lib/dashboard';
import {
  type Direction,
  GRID_GAP,
  GRID_ROW,
  moveItem,
  readingOrder,
  resizeItem,
  stepItem,
} from '@/lib/dashboard-grid';
import { cn } from '@/lib/utils';

type Props = {
  components: ComponentForm[];
  errors: Record<string, string>;
  disabled: boolean;
  reportNameOf: (reportId: string) => string | null;
  onChange: (components: ComponentForm[]) => void;
  onEdit: (key: string) => void;
  onRemove: (key: string) => void;
};

const area = (c: ComponentForm) => `${c.y + 1} / ${c.x + 1} / span ${c.h} / span ${c.w}`;

/**
 * The components as boxes on the grid: drag the handle to move, the corner to
 * resize; the arrow and size buttons of a box do the same with the keyboard.
 * What a drag would give is shown while it lasts.
 */
export function GridEditor({
  components,
  errors,
  disabled,
  reportNameOf,
  onChange,
  onEdit,
  onRemove,
}: Props) {
  const t = useTranslations('Dashboards');
  const id = useId();
  const gridRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<ComponentForm[] | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const shown = preview ?? components;

  /** Width of a column with its gap, in px. */
  const columnStep = () =>
    ((gridRef.current?.clientWidth ?? 0) + GRID_GAP) / DASHBOARD_GRID.columns;

  function moved({ active, delta }: Pick<DragMoveEvent, 'active' | 'delta'>): ComponentForm[] {
    const key = String(active.id);
    const item = components.find((c) => c.key === key)!;
    const y = item.y + delta.y / (GRID_ROW + GRID_GAP);
    return moveItem(components, key, item.x + delta.x / columnStep(), y);
  }
  function finish(next: ComponentForm[] | null) {
    setPreview(null);
    setDragged(null);
    if (next) onChange(next);
  }
  function change(key: string, next: ComponentForm[]) {
    onChange(next);
    const c = next.find((x) => x.key === key)!;
    setAnnouncement(
      t('placed', { title: c.title, column: c.x + 1, row: c.y + 1, width: c.w, height: c.h }),
    );
  }

  const target = dragged === null ? undefined : shown.find((c) => c.key === dragged);
  return (
    <div className="overflow-x-auto pb-2">
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <DndContext
        id={id}
        sensors={sensors}
        onDragStart={({ active }) => setDragged(String(active.id))}
        onDragMove={(e) => setPreview(moved(e))}
        onDragCancel={() => finish(null)}
        onDragEnd={(e) => finish(moved(e))}
      >
        <div
          ref={gridRef}
          data-testid="grid-editor"
          className="relative grid min-w-[760px] grid-cols-12"
          style={{ gap: GRID_GAP, gridAutoRows: GRID_ROW }}
        >
          {target && (
            <div
              aria-hidden="true"
              className="rounded-lg border-2 border-dashed border-primary bg-[#E8F0FA]"
              style={{ gridArea: area(target) }}
            />
          )}
          {readingOrder(shown).map((c) => (
            <Box
              key={c.key}
              // The dragged box follows the pointer from where it was.
              component={c.key === dragged ? components.find((x) => x.key === c.key)! : c}
              error={errors[c.key] ?? null}
              disabled={disabled}
              reportName={reportNameOf(c.reportId)}
              columnStep={columnStep}
              onStep={(direction) => change(c.key, stepItem(components, c.key, direction))}
              onSize={(w, h) => change(c.key, resizeItem(components, c.key, c.w + w, c.h + h))}
              onResize={(w, h, done) => {
                const next = resizeItem(components, c.key, w, h);
                if (done) finish(next);
                else setPreview(next);
              }}
              onResizeCancel={() => finish(null)}
              onEdit={() => onEdit(c.key)}
              onRemove={() => onRemove(c.key)}
            />
          ))}
        </div>
      </DndContext>
    </div>
  );
}

const ARROWS: [Direction, string][] = [
  ['left', '←'],
  ['right', '→'],
  ['up', '↑'],
  ['down', '↓'],
];
const SIZES = [
  ['narrower', '−', -1, 0],
  ['wider', '+', 1, 0],
  ['shorter', '−', 0, -1],
  ['taller', '+', 0, 1],
] as const;
const iconClass = cn(smallButtonClass, 'size-7 shrink-0 justify-center px-0');

type BoxProps = {
  component: ComponentForm;
  error: string | null;
  disabled: boolean;
  reportName: string | null;
  columnStep: () => number;
  onStep: (direction: Direction) => void;
  onSize: (w: number, h: number) => void;
  onResize: (w: number, h: number, done: boolean) => void;
  onResizeCancel: () => void;
  onEdit: () => void;
  onRemove: () => void;
};

function Box({
  component: c,
  error,
  disabled,
  reportName,
  columnStep,
  onStep,
  onSize,
  onResize,
  onResizeCancel,
  onEdit,
  onRemove,
}: BoxProps) {
  const t = useTranslations('Dashboards');
  const [arranging, setArranging] = useState(false);
  const { listeners, setNodeRef, setActivatorNodeRef, transform, isDragging } = useDraggable({
    id: c.key,
    disabled,
  });
  const start = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const { title } = c;

  const sizeAt = (e: PointerEvent) => {
    const s = start.current!;
    return [
      s.w + (e.clientX - s.x) / columnStep(),
      s.h + (e.clientY - s.y) / (GRID_ROW + GRID_GAP),
    ] as const;
  };
  const style: CSSProperties = {
    gridArea: area(c),
    transform: transform ? `translate(${transform.x}px, ${transform.y}px)` : undefined,
  };

  return (
    <section
      ref={setNodeRef}
      style={style}
      aria-label={title}
      data-testid="grid-box"
      data-place={`${c.x},${c.y},${c.w},${c.h}`}
      className={cn(
        cardClass,
        'relative flex min-w-0 flex-col gap-1 overflow-hidden px-2.5 py-2',
        error && 'border-destructive',
        isDragging && 'z-10 border-primary opacity-90 shadow-lg',
      )}
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...listeners}
          disabled={disabled}
          // The keyboard way is the arrange button next to it.
          tabIndex={-1}
          aria-hidden="true"
          data-testid="grid-drag"
          className="flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted"
        >
          <GripIcon className="size-4" />
        </button>
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold" title={title}>
          {title}
        </span>
        <button
          type="button"
          className={iconClass}
          disabled={disabled}
          aria-expanded={arranging}
          aria-label={t('arrange', { title })}
          title={t('arrange', { title })}
          onClick={() => setArranging((on) => !on)}
        >
          ✥
        </button>
        <button
          type="button"
          className={iconClass}
          disabled={disabled}
          aria-label={t('editComponent', { title })}
          onClick={onEdit}
        >
          <PencilIcon className="size-3.5" />
        </button>
        <button
          type="button"
          className={iconClass}
          disabled={disabled}
          aria-label={t('removeComponent', { title })}
          onClick={onRemove}
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      {arranging ? (
        <div className="flex flex-wrap items-center gap-1 overflow-auto text-xs">
          {ARROWS.map(([direction, text]) => (
            <button
              key={direction}
              type="button"
              className={iconClass}
              disabled={disabled}
              aria-label={t(`move.${direction}`, { title })}
              onClick={() => onStep(direction)}
            >
              {text}
            </button>
          ))}
          {SIZES.map(([size, text, w, h]) => (
            <span key={size} className="flex items-center gap-1">
              {text === '−' && <span>{t(w ? 'width' : 'height')}</span>}
              <button
                type="button"
                className={iconClass}
                disabled={disabled}
                aria-label={t(`size.${size}`, { title })}
                onClick={() => onSize(w, h)}
              >
                {text}
              </button>
            </span>
          ))}
        </div>
      ) : (
        <div className="min-h-0 overflow-hidden px-1 text-xs text-muted-foreground">
          <div className="truncate">
            {t(`types.${c.type}`)}
            {reportName && ` · ${reportName}`}
          </div>
          {error && (
            <p role="alert" className="m-0 mt-1 text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
      <div
        aria-hidden="true"
        data-testid="grid-resize"
        className="absolute right-0 bottom-0 size-5 cursor-nwse-resize touch-none rounded-br-lg border-r-[3px] border-b-[3px] border-[#A8A8A8] hover:border-primary"
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = { x: e.clientX, y: e.clientY, w: c.w, h: c.h };
        }}
        onPointerMove={(e) => start.current && onResize(...sizeAt(e), false)}
        onPointerUp={(e) => {
          if (!start.current) return;
          const size = sizeAt(e);
          start.current = null;
          onResize(...size, true);
        }}
        onPointerCancel={() => {
          start.current = null;
          onResizeCancel();
        }}
      />
    </section>
  );
}
