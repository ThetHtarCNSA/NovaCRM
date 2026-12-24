import { describe, expect, it } from 'vitest';
import { arrangeNavigation, mergeOrder } from './navigation-order';

const item = (objectId: string, hidden = false) => ({ objectId, hidden });

describe('arrangeNavigation', () => {
  it('uses the default when the user has not personalized', () => {
    expect(arrangeNavigation(['a', 'b', 'c'], ['c', 'a'], [])).toEqual([
      item('c'),
      item('a'),
      item('b', true),
    ]);
  });

  it("uses the user's order and hidden items", () => {
    const personal = [item('c'), item('b', true), item('a')];
    expect(arrangeNavigation(['a', 'b', 'c'], ['a', 'b', 'c'], personal)).toEqual([
      item('c'),
      item('a'),
      item('b', true),
    ]);
  });

  it('appends objects without an item when they are in the default, else hides them', () => {
    expect(arrangeNavigation(['a', 'b', 'c', 'd'], ['c', 'a', 'd'], [item('a')])).toEqual([
      item('a'),
      item('c'),
      item('d'),
      item('b', true),
    ]);
  });

  it('leaves out objects the user cannot open', () => {
    expect(arrangeNavigation(['a'], ['b', 'a'], [])).toEqual([item('a')]);
    expect(arrangeNavigation(['a'], ['a'], [item('b'), item('a')])).toEqual([item('a')]);
  });
});

describe('mergeOrder', () => {
  it('keeps unmentioned items after the item they followed', () => {
    expect(mergeOrder(['a', 'x', 'b'], ['b', 'a'])).toEqual(['b', 'a', 'x']);
    expect(mergeOrder(['a', 'x', 'b'], ['a', 'b'])).toEqual(['a', 'x', 'b']);
    expect(mergeOrder(['x', 'y', 'a'], ['a', 'c'])).toEqual(['x', 'y', 'a', 'c']);
  });

  it('is the new order when every item is mentioned', () => {
    expect(mergeOrder(['a', 'b'], ['b', 'a'])).toEqual(['b', 'a']);
    expect(mergeOrder([], ['b', 'a'])).toEqual(['b', 'a']);
  });
});
