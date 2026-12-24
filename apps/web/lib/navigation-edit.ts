import type {
  NavCustomLabel,
  NavigationTab,
  UpdateDefaultNavigationRequest,
  UpdateNavigationRequest,
} from '@novacrm/shared';
import { localizedPlural } from './labels';

/*
 * Editing the navigation items (personal dialog and Setup > Navigation), free
 * of React for unit tests. A list holds the shown tabs in order, then the
 * hidden ones, as the API sends them.
 */

/** The tab's name for the user: their own name for it, else the object's plural label. */
export function navTabLabel(
  tab: Pick<NavigationTab, 'customLabel' | 'pluralJa' | 'pluralEn'>,
  locale: string,
): string {
  return tab.customLabel?.[locale === 'en' ? 'en' : 'ja'] || localizedPlural(tab, locale);
}

export const shownTabs = (tabs: readonly NavigationTab[]) => tabs.filter((t) => !t.hidden);
export const hiddenTabs = (tabs: readonly NavigationTab[]) => tabs.filter((t) => t.hidden);

/** Moves the shown tab `apiName` to the place of the shown tab `target` (drag & drop). */
export function moveTabTo(
  tabs: readonly NavigationTab[],
  apiName: string,
  target: string,
): NavigationTab[] {
  const shown = shownTabs(tabs);
  const from = shown.findIndex((t) => t.apiName === apiName);
  const to = shown.findIndex((t) => t.apiName === target);
  if (from < 0 || to < 0) return tabs.slice();
  const [moved] = shown.splice(from, 1);
  shown.splice(to, 0, moved!);
  return [...shown, ...hiddenTabs(tabs)];
}

/** Moves a shown tab one place up (-1) or down (+1); unchanged at the ends. */
export function moveTabBy(
  tabs: readonly NavigationTab[],
  apiName: string,
  delta: -1 | 1,
): NavigationTab[] {
  const shown = shownTabs(tabs);
  const target = shown[shown.findIndex((t) => t.apiName === apiName) + delta];
  return target ? moveTabTo(tabs, apiName, target.apiName) : tabs.slice();
}

/** Removes a tab from the bar, or adds it at the end of the bar. */
export function setTabHidden(
  tabs: readonly NavigationTab[],
  apiName: string,
  hidden: boolean,
): NavigationTab[] {
  const tab = tabs.find((t) => t.apiName === apiName);
  if (!tab || tab.hidden === hidden) return tabs.slice();
  const others = tabs.filter((t) => t !== tab);
  const changed = { ...tab, hidden };
  // Between the shown and the hidden tabs: last shown one, or first hidden one.
  return [...shownTabs(others), changed, ...hiddenTabs(others)];
}

export function renameTab(
  tabs: readonly NavigationTab[],
  apiName: string,
  customLabel: NavCustomLabel,
): NavigationTab[] {
  return tabs.map((t) => (t.apiName === apiName ? { ...t, customLabel } : t));
}

/** 「デフォルトに戻す」: the tenant default's tabs in order, no names of the user's own. */
export function defaultTabsFrom(
  tabs: readonly NavigationTab[],
  defaultTabs: readonly string[],
): NavigationTab[] {
  const byName = new Map(tabs.map((t) => [t.apiName, t]));
  const isDefault = new Set(defaultTabs);
  return [
    ...defaultTabs.flatMap((name) => {
      const tab = byName.get(name);
      return tab ? [{ ...tab, hidden: false, customLabel: null }] : [];
    }),
    ...tabs
      .filter((t) => !isDefault.has(t.apiName))
      .map((t) => ({ ...t, hidden: true, customLabel: null })),
  ];
}

/** Body of PUT /navigation/tabs. */
export function navigationBody(tabs: readonly NavigationTab[]): UpdateNavigationRequest {
  return {
    tabs: tabs.map(({ apiName, hidden, customLabel }) => ({ apiName, hidden, customLabel })),
  };
}

/** Body of PUT /navigation/default. */
export function defaultNavigationBody(
  tabs: readonly NavigationTab[],
  allowPersonalization: boolean,
): UpdateDefaultNavigationRequest {
  return { allowPersonalization, tabs: tabs.map(({ apiName, hidden }) => ({ apiName, hidden })) };
}
