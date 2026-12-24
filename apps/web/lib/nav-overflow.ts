/**
 * Which main tabs fit on the one-line tab bar (Salesforce: the rest go into
 * a 「さらに表示 ▼」 menu at the end). Pure: the component measures the
 * widths (ResizeObserver) and renders the result.
 */

/** Below this width of the tab bar (phones): only ホーム + 「さらに表示」. */
export const COMPACT_NAV_MAX_WIDTH = 640;

export interface NavFitInput {
  /** Width of every tab in display order; index 0 is ホーム, which always stays. */
  widths: readonly number[];
  /** Width of the bar the tabs go in. */
  available: number;
  /** Width of the 「さらに表示」 button; only needed when some tabs overflow. */
  moreWidth: number;
  /**
   * Width always kept free at the right end of the bar, for action buttons
   * that come after the tabs (e.g. the ✏️ "edit tabs" button, milestone 6-A).
   */
  reservedWidth?: number;
  /** The current page's tab: always in the visible bar (swapped in when needed). */
  activeIndex?: number | null;
  /** Phone layout: ホーム only; every other tab is in the menu. */
  compact?: boolean;
}

export interface NavFit {
  /** Indexes shown in the bar, in the order to show them. */
  visible: number[];
  /** Indexes in the 「さらに表示」 menu, in tab order. */
  overflow: number[];
}

export function fitNavTabs({
  widths,
  available,
  moreWidth,
  reservedWidth = 0,
  activeIndex = null,
  compact = false,
}: NavFitInput): NavFit {
  const all = widths.map((_, i) => i);
  if (all.length === 0) return { visible: [], overflow: [] };
  if (compact) return { visible: [0], overflow: all.slice(1) };

  const budget = available - reservedWidth;
  const total = widths.reduce((sum, w) => sum + w, 0);
  if (total <= budget) return { visible: all, overflow: [] };

  // Some tabs overflow: the 「さらに表示」 button needs room too. Tabs keep
  // their order: the first one that does not fit ends the bar.
  const room = budget - moreWidth;
  const visible = [0];
  let used = widths[0]!;
  for (let i = 1; i < widths.length; i++) {
    if (used + widths[i]! > room) break;
    visible.push(i);
    used += widths[i]!;
  }

  const active = activeIndex ?? -1;
  if (active > 0 && active < widths.length && !visible.includes(active)) {
    // Make room for the active tab by moving the last visible tabs to the
    // menu, then show it at the end of the bar (even when it is wider than
    // the room on its own: the current page's tab is always visible).
    while (visible.length > 1 && used + widths[active]! > room) {
      used -= widths[visible.pop()!]!;
    }
    visible.push(active);
  }

  const shown = new Set(visible);
  return { visible, overflow: all.filter((i) => !shown.has(i)) };
}
