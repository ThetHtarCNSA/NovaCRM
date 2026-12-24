import { describe, expect, it } from 'vitest';
import { fitNavTabs } from '../lib/nav-overflow';

// ホーム = 60, then five object tabs of 100; the 「さらに表示」 button = 90.
const widths = [60, 100, 100, 100, 100, 100];
const base = { widths, moreWidth: 90 };

describe('fitNavTabs()', () => {
  it('shows every tab when they all fit (no 「さらに表示」)', () => {
    expect(fitNavTabs({ ...base, available: 560 })).toEqual({
      visible: [0, 1, 2, 3, 4, 5],
      overflow: [],
    });
    // Exactly the total width still fits.
    expect(fitNavTabs({ ...base, available: 560 }).overflow).toEqual([]);
  });

  it('moves the tabs that do not fit into the menu, keeping room for 「さらに表示」', () => {
    // 559 < 560: overflow; room for tabs = 559 - 90 = 469 → ホーム + 4 tabs (460).
    expect(fitNavTabs({ ...base, available: 559 })).toEqual({
      visible: [0, 1, 2, 3, 4],
      overflow: [5],
    });
    // room = 400 - 90 = 310 → ホーム + 2 tabs (260).
    expect(fitNavTabs({ ...base, available: 400 })).toEqual({
      visible: [0, 1, 2],
      overflow: [3, 4, 5],
    });
  });

  it('keeps the tab order: a narrow tab after a wide one that overflows goes to the menu too', () => {
    expect(fitNavTabs({ widths: [60, 100, 300, 50], available: 300, moreWidth: 90 })).toEqual({
      visible: [0, 1],
      overflow: [2, 3],
    });
  });

  it('keeps reservedWidth free at the right end (future action buttons)', () => {
    // Without the reserve everything fits in 560; with 40 reserved it does not.
    expect(fitNavTabs({ ...base, available: 560, reservedWidth: 40 })).toEqual({
      // room = 560 - 40 - 90 = 430 → ホーム + 3 tabs (360).
      visible: [0, 1, 2, 3],
      overflow: [4, 5],
    });
    // The reserve counts when no tab overflows too.
    expect(fitNavTabs({ ...base, available: 600, reservedWidth: 40 }).overflow).toEqual([]);
    expect(fitNavTabs({ ...base, available: 599, reservedWidth: 40 }).overflow).toEqual([5]);
  });

  it('swaps the active tab into the bar when it is in the menu', () => {
    // room = 310 → ホーム + tabs 1, 2; the active tab 4 replaces tab 2.
    expect(fitNavTabs({ ...base, available: 400, activeIndex: 4 })).toEqual({
      visible: [0, 1, 4],
      overflow: [2, 3, 5],
    });
  });

  it('drops as many tabs as needed for a wide active tab', () => {
    const fit = fitNavTabs({
      widths: [60, 100, 100, 100, 220],
      available: 400,
      moreWidth: 90,
      activeIndex: 4,
    });
    // room = 310: ホーム (60) + active (220) = 280; no other tab fits next to them.
    expect(fit).toEqual({ visible: [0, 4], overflow: [1, 2, 3] });
  });

  it('shows the active tab even when it is wider than the room on its own', () => {
    expect(
      fitNavTabs({ widths: [60, 100, 500], available: 300, moreWidth: 90, activeIndex: 2 }),
    ).toEqual({ visible: [0, 2], overflow: [1] });
  });

  it('changes nothing when the active tab is already visible (or is ホーム)', () => {
    const plain = fitNavTabs({ ...base, available: 400 });
    expect(fitNavTabs({ ...base, available: 400, activeIndex: 1 })).toEqual(plain);
    expect(fitNavTabs({ ...base, available: 400, activeIndex: 0 })).toEqual(plain);
    expect(fitNavTabs({ ...base, available: 400, activeIndex: null })).toEqual(plain);
    // An index that is not a tab is ignored.
    expect(fitNavTabs({ ...base, available: 400, activeIndex: 99 })).toEqual(plain);
  });

  it('always keeps ホーム, even when nothing else fits', () => {
    expect(fitNavTabs({ ...base, available: 100 })).toEqual({
      visible: [0],
      overflow: [1, 2, 3, 4, 5],
    });
  });

  it('compact (phone): ホーム only, every object tab in the menu, also the active one', () => {
    expect(fitNavTabs({ ...base, available: 2000, compact: true, activeIndex: 3 })).toEqual({
      visible: [0],
      overflow: [1, 2, 3, 4, 5],
    });
    expect(fitNavTabs({ widths: [60], available: 300, moreWidth: 90, compact: true })).toEqual({
      visible: [0],
      overflow: [],
    });
  });

  it('handles no tabs', () => {
    expect(fitNavTabs({ widths: [], available: 300, moreWidth: 90 })).toEqual({
      visible: [],
      overflow: [],
    });
  });
});
