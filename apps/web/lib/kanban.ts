import {
  formatFieldValue,
  type KanbanColumn,
  type KanbanResponse,
  normalizeDecimal,
  type RecordDescribeField,
  type RecordDetail,
  type RecordLocale,
} from '@novacrm/shared';
import type { ListState } from './record-list';

/*
 * Kanban board without React: the API query, and what a moved card changes on
 * the screen (shown at once; put back when the API refuses the update).
 */

/** Fields of a card besides the record name. */
export const KANBAN_CARD_FIELDS = 4;

export function kanbanQuery(
  state: ListState,
  locale: string,
  more?: { column: string; cursor: string },
): string {
  const params = new URLSearchParams({ locale });
  if (state.view) params.set('view', state.view);
  if (state.q) params.set('q', state.q);
  if (state.sort) {
    params.set('sort', state.sort);
    params.set('dir', state.dir);
  }
  if (state.group) params.set('groupBy', state.group);
  if (state.sum) params.set('sumField', state.sum);
  if (more) {
    params.set('column', more.column);
    params.set('cursor', more.cursor);
  }
  return params.toString();
}

/** a + b of decimal strings, exact (no floating point). */
export function addDecimals(a: string, b: string): string {
  const parts = [a, b].map((v) => {
    const [whole = '0', fraction = ''] = v.replace('-', '').split('.');
    return { negative: v.startsWith('-'), whole, fraction };
  });
  const scale = Math.max(...parts.map((p) => p.fraction.length));
  const total = parts.reduce((sum, p) => {
    const n = BigInt(p.whole + p.fraction.padEnd(scale, '0'));
    return sum + (p.negative ? -n : n);
  }, 0n);
  const digits = String(total < 0n ? -total : total).padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const text = `${total < 0n ? '-' : ''}${whole}.${digits.slice(digits.length - scale)}`;
  return normalizeDecimal(scale === 0 ? text.slice(0, -1) : text) ?? '0';
}

export interface CardPlace {
  column: string;
  index: number;
}

export function findCard(
  board: KanbanResponse,
  id: string,
): { place: CardPlace; record: RecordDetail } | null {
  for (const { value, records } of board.columns) {
    const index = records.findIndex((r) => r.id === id);
    if (index >= 0) return { place: { column: value, index }, record: records[index]! };
  }
  return null;
}

/**
 * The board with the card at another place (counts and sums follow). `record`
 * replaces the card's record (the saved one). Unchanged when the card or the
 * column is not there.
 */
export function moveCard(
  board: KanbanResponse,
  id: string,
  to: CardPlace,
  options: {
    sumField: RecordDescribeField | null;
    locale: RecordLocale;
    record?: RecordDetail;
  },
): KanbanResponse {
  const found = findCard(board, id);
  if (!found || !board.columns.some((c) => c.value === to.column)) return board;
  const record = options.record ?? found.record;
  const amount = (r: RecordDetail) =>
    normalizeDecimal(r.fields[options.sumField?.apiName ?? '']?.value) ?? '0';
  const change = (column: KanbanColumn, count: 1 | -1, value: string): KanbanColumn => {
    if (column.sum === null || !options.sumField) return { ...column, count: column.count + count };
    const negated = value.startsWith('-') ? value.slice(1) : `-${value}`;
    const sum = addDecimals(column.sum, count === 1 ? value : negated);
    const sumDisplay = formatFieldValue(options.sumField, sum, { locale: options.locale });
    return { ...column, count: column.count + count, sum, sumDisplay };
  };
  const columns = board.columns.map((column) => {
    let next = column;
    if (column.value === found.place.column) {
      next = change(next, -1, amount(found.record));
      next = { ...next, records: next.records.filter((r) => r.id !== id) };
    }
    if (column.value === to.column) {
      next = change(next, 1, amount(record));
      next = { ...next, records: next.records.toSpliced(to.index, 0, record) };
    }
    return next;
  });
  return { ...board, columns };
}

/** The board with the next cards of a column (each card once: it may have been moved meanwhile). */
export function addCards(board: KanbanResponse, more: KanbanColumn): KanbanResponse {
  const known = new Set(board.columns.flatMap((c) => c.records.map((r) => r.id)));
  return {
    ...board,
    columns: board.columns.map((column) =>
      column.value === more.value
        ? {
            ...column,
            records: [...column.records, ...more.records.filter((r) => !known.has(r.id))],
            nextCursor: more.nextCursor,
          }
        : column,
    ),
  };
}
