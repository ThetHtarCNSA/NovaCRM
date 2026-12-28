import {
  DASHBOARD_GRID,
  type DashboardComponentType,
  type GridBox,
  minComponentSize,
} from '@novacrm/shared';

/*
 * Arranging the components of a dashboard, free of React for unit tests.
 * Components fall up until they touch the one above, so they never overlap
 * and there are no empty rows; columns may stay empty.
 */

export interface GridItem extends GridBox {
  key: string;
  type: DashboardComponentType;
}

/** Height of one row and the space between cells, in px. */
export const GRID_ROW = 56;
export const GRID_GAP = 12;
export const boxHeight = (h: number) => h * GRID_ROW + (h - 1) * GRID_GAP;

const middle = (box: GridBox) => box.y + box.h / 2;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const sharesColumn = (a: GridBox, b: GridBox) => a.x < b.x + b.w && b.x < a.x + a.w;

/** Stacks the items from top to bottom by `rank` (default: the middle of each). */
function settle<T extends GridItem>(items: readonly T[], rank?: { key: string; at: number }): T[] {
  const rankOf = (i: T) => (i.key === rank?.key ? rank.at : middle(i));
  const order = [...items].sort(
    (a, b) =>
      rankOf(a) - rankOf(b) ||
      // At the same height the changed item keeps its place.
      Number(b.key === rank?.key) - Number(a.key === rank?.key) ||
      a.x - b.x,
  );
  const placed: T[] = [];
  for (const item of order) {
    const y = Math.max(0, ...placed.filter((p) => sharesColumn(p, item)).map((p) => p.y + p.h));
    placed.push({ ...item, y });
  }
  // The caller's order: React keeps the elements (and the drag) alive.
  return items.map((i) => placed.find((p) => p.key === i.key)!);
}

/** Items from top to bottom, left to right: the order on phones and for screen readers. */
export const readingOrder = <T extends GridBox>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => a.y - b.y || a.x - b.x);

/**
 * Moves an item to column `x` and height `y` (a fraction while dragging). It
 * goes above or below another one when its leading edge passes the middle of
 * that one.
 */
export function moveItem<T extends GridItem>(
  items: readonly T[],
  key: string,
  x: number,
  y: number,
): T[] {
  const item = items.find((i) => i.key === key);
  if (!item) return items.slice();
  const column = clamp(Math.round(x), 0, DASHBOARD_GRID.columns - item.w);
  const at = y < item.y ? y : y > item.y ? y + item.h : middle(item);
  return settle(
    items.map((i) => (i.key === key ? { ...i, x: column } : i)),
    { key, at },
  );
}

export type Direction = 'left' | 'right' | 'up' | 'down';

/** One step with the keyboard: a column, or past the next item above / below. */
export function stepItem<T extends GridItem>(
  items: readonly T[],
  key: string,
  direction: Direction,
): T[] {
  const item = items.find((i) => i.key === key);
  if (!item) return items.slice();
  if (direction === 'left') return moveItem(items, key, item.x - 1, item.y);
  if (direction === 'right') return moveItem(items, key, item.x + 1, item.y);
  const others = items.filter((i) => i.key !== key && sharesColumn(i, item));
  const passed =
    direction === 'up'
      ? others.filter((i) => i.y < item.y).sort((a, b) => b.y + b.h - (a.y + a.h))[0]
      : others.filter((i) => i.y > item.y).sort((a, b) => a.y - b.y)[0];
  if (!passed) return items.slice();
  const at = middle(passed) + (direction === 'up' ? -0.01 : 0.01);
  return settle(items, { key, at });
}

/** New size, within the smallest size of the type and the grid; the others make room. */
export function resizeItem<T extends GridItem>(
  items: readonly T[],
  key: string,
  w: number,
  h: number,
): T[] {
  const item = items.find((i) => i.key === key);
  if (!item) return items.slice();
  const min = minComponentSize(item.type);
  const size = {
    w: clamp(Math.round(w), min.w, DASHBOARD_GRID.columns - item.x),
    h: clamp(Math.round(h), min.h, DASHBOARD_GRID.maxHeight),
  };
  // Ranked by its top, so what is beside it moves below, not above.
  return settle(
    items.map((i) => (i.key === key ? { ...i, ...size } : i)),
    { key, at: item.y },
  );
}

export const removeItem = <T extends GridItem>(items: readonly T[], key: string): T[] =>
  settle(items.filter((i) => i.key !== key));

/** Replaces an item (another type may need more room). */
export function replaceItem<T extends GridItem>(items: readonly T[], next: T): T[] {
  const min = minComponentSize(next.type);
  const w = Math.max(next.w, min.w);
  const x = Math.min(next.x, DASHBOARD_GRID.columns - w);
  const fitted = { ...next, w, x, h: Math.max(next.h, min.h) };
  return settle(
    items.map((i) => (i.key === next.key ? fitted : i)),
    { key: next.key, at: next.y },
  );
}

const START_SIZE: Record<DashboardComponentType, { w: number; h: number }> = {
  kpi: { w: 3, h: 2 },
  bar: { w: 6, h: 5 },
  horizontal_bar: { w: 6, h: 5 },
  line: { w: 6, h: 5 },
  donut: { w: 6, h: 5 },
  table: { w: 6, h: 5 },
};

/** Adds an item where there is room in the last row, else below everything. */
export function addItem<T extends GridItem>(
  items: readonly T[],
  item: Omit<T, keyof GridBox>,
): T[] {
  const size = START_SIZE[item.type];
  const bottom = Math.max(0, ...items.map((i) => i.y + i.h));
  const last = items.filter((i) => i.y + i.h === bottom);
  const right = Math.max(0, ...last.map((i) => i.x + i.w));
  const fits = right > 0 && right + size.w <= DASHBOARD_GRID.columns;
  const next = { ...item, ...size, x: fits ? right : 0, y: bottom } as T;
  return settle([...items, next], { key: next.key, at: bottom });
}
