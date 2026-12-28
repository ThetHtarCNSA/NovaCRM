import { boxesOverlap } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  addItem,
  type GridItem,
  moveItem,
  readingOrder,
  removeItem,
  replaceItem,
  resizeItem,
  stepItem,
} from '../lib/dashboard-grid';

const box = (key: string, x: number, y: number, w: number, h: number): GridItem => ({
  key,
  type: h < 4 ? 'kpi' : 'bar',
  x,
  y,
  w,
  h,
});
const view = (items: GridItem[]) =>
  Object.fromEntries(items.map((i) => [i.key, [i.x, i.y, i.w, i.h]]));
/** Two numbers side by side, a chart below both. */
const items = [box('a', 0, 0, 6, 2), box('b', 6, 0, 6, 2), box('c', 0, 2, 12, 5)];

describe('moveItem', () => {
  it('goes above another one when its top passes the middle of that one', () => {
    expect(view(moveItem(items, 'c', 0, 1.2))).toEqual(view(items));
    expect(view(moveItem(items, 'c', 0, 0.9))).toEqual({
      c: [0, 0, 12, 5],
      a: [0, 5, 6, 2],
      b: [6, 5, 6, 2],
    });
  });

  it('goes below when its bottom passes the middle; the others move up', () => {
    expect(view(moveItem(items, 'a', 0, 3))).toEqual({
      a: [0, 7, 6, 2],
      b: [6, 0, 6, 2],
      c: [0, 2, 12, 5],
    });
  });

  it('stays inside the columns', () => {
    expect(moveItem(items, 'a', 40, 0).find((i) => i.key === 'a')!.x).toBe(6);
    expect(moveItem(items, 'b', -3, 0).find((i) => i.key === 'b')!.x).toBe(0);
  });

  it('keeps the order of the list', () => {
    expect(moveItem(items, 'c', 0, 0).map((i) => i.key)).toEqual(['a', 'b', 'c']);
  });
});

describe('stepItem (keyboard)', () => {
  it('one column, or past the next one above / below', () => {
    const narrow = [box('a', 0, 0, 3, 2), box('b', 0, 2, 3, 2), box('c', 0, 4, 3, 2)];
    expect(view(stepItem(narrow, 'a', 'right')).a).toEqual([1, 0, 3, 2]);
    const ys = (list: GridItem[]) => list.map((i) => i.y);
    expect(ys(stepItem(narrow, 'c', 'up'))).toEqual([0, 4, 2]);
    expect(ys(stepItem(narrow, 'a', 'down'))).toEqual([2, 0, 4]);
    expect(ys(stepItem(narrow, 'a', 'up'))).toEqual([0, 2, 4]);
    expect(ys(stepItem(narrow, 'c', 'down'))).toEqual([0, 2, 4]);
  });
});

describe('resizeItem', () => {
  it('what is beside or below makes room', () => {
    expect(view(resizeItem(items, 'a', 8, 3))).toEqual({
      a: [0, 0, 8, 3],
      b: [6, 3, 6, 2],
      c: [0, 5, 12, 5],
    });
  });

  it('not smaller than the type allows, not wider than the grid', () => {
    expect(view(resizeItem(items, 'c', 1, 1)).c!.slice(2)).toEqual([3, 4]);
    expect(view(resizeItem(items, 'b', 99, 99)).b).toEqual([6, 0, 6, 12]);
  });
});

describe('add, replace, remove', () => {
  it('fills the last row, then starts a new one', () => {
    let list: GridItem[] = [];
    for (const key of ['1', '2', '3', '4', '5']) list = addItem(list, { key, type: 'kpi' });
    expect(list.map((i) => [i.x, i.y])).toEqual([
      [0, 0],
      [3, 0],
      [6, 0],
      [9, 0],
      [0, 2],
    ]);
  });

  it('another type gets the room it needs; a removed one leaves no gap', () => {
    const next = replaceItem(items, { ...items[1]!, type: 'line' });
    expect(view(next).b).toEqual([6, 0, 6, 4]);
    expect(view(next).c).toEqual([0, 4, 12, 5]);
    expect(view(removeItem(removeItem(items, 'a'), 'b'))).toEqual({ c: [0, 0, 12, 5] });
  });
});

it('never overlaps, whatever is done', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  let list: GridItem[] = [];
  for (let i = 0; i < 12; i++) {
    list = addItem(list, { key: String(i), type: i % 3 ? 'bar' : 'kpi' });
  }
  const directions = ['left', 'right', 'up', 'down'] as const;
  for (let n = 0; n < 500; n++) {
    const key = String(random(12));
    if (n % 3 === 0) list = moveItem(list, key, random(14) - 1, random(40) / 2);
    else if (n % 3 === 1) list = resizeItem(list, key, random(14), random(14));
    else list = stepItem(list, key, directions[random(4)]!);
    for (const a of list) {
      expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= 12 && Number.isInteger(a.y)).toBe(true);
      expect(list.some((b) => b !== a && boxesOverlap(a, b))).toBe(false);
    }
  }
  expect(readingOrder(list)[0]!.y).toBe(0);
});
