import type { NavigationTab } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  defaultNavigationBody,
  defaultTabsFrom,
  moveTabBy,
  moveTabTo,
  navigationBody,
  navTabLabel,
  renameTab,
  setTabHidden,
} from '../lib/navigation-edit';

const tab = (apiName: string, extra: Partial<NavigationTab> = {}): NavigationTab => ({
  itemType: 'object',
  apiName,
  labelJa: apiName,
  labelEn: apiName,
  pluralJa: `${apiName}一覧`,
  pluralEn: `${apiName}s`,
  color: null,
  inDevelopment: false,
  hidden: false,
  customLabel: null,
  ...extra,
});
/** "A B -C": C is hidden. */
const view = (tabs: NavigationTab[]) =>
  tabs.map((t) => (t.hidden ? '-' : '') + t.apiName).join(' ');
const tabs = [tab('A'), tab('B'), tab('C'), tab('D', { hidden: true })];

describe('navTabLabel', () => {
  it('uses the custom name of the language, else the plural label', () => {
    expect(navTabLabel(tab('A'), 'ja')).toBe('A一覧');
    const renamed = tab('A', { customLabel: { ja: '顧客', en: null } });
    expect(navTabLabel(renamed, 'ja')).toBe('顧客');
    expect(navTabLabel(renamed, 'en')).toBe('As');
    expect(navTabLabel(tab('A', { customLabel: { ja: '', en: '' } }), 'ja')).toBe('A一覧');
  });
});

describe('order', () => {
  it('moves a tab to the place of another one, in both directions', () => {
    expect(view(moveTabTo(tabs, 'A', 'C'))).toBe('B C A -D');
    expect(view(moveTabTo(tabs, 'C', 'A'))).toBe('C A B -D');
    expect(view(moveTabTo(tabs, 'A', 'D'))).toBe('A B C -D');
  });

  it('moves up and down, not past the ends', () => {
    expect(view(moveTabBy(tabs, 'B', -1))).toBe('B A C -D');
    expect(view(moveTabBy(tabs, 'B', 1))).toBe('A C B -D');
    expect(view(moveTabBy(tabs, 'A', -1))).toBe('A B C -D');
    expect(view(moveTabBy(tabs, 'C', 1))).toBe('A B C -D');
  });
});

describe('remove, add, rename, reset', () => {
  it('removes a tab and adds one at the end of the bar', () => {
    expect(view(setTabHidden(tabs, 'A', true))).toBe('B C -A -D');
    expect(view(setTabHidden(tabs, 'D', false))).toBe('A B C D');
    expect(view(setTabHidden(tabs, 'A', false))).toBe('A B C -D');
  });

  it('renames one tab only', () => {
    const renamed = renameTab(tabs, 'B', { ja: '新', en: null });
    expect(renamed.map((t) => t.customLabel)).toEqual([null, { ja: '新', en: null }, null, null]);
  });

  it('goes back to the default without custom names', () => {
    const edited = renameTab(tabs, 'C', { ja: '新', en: null });
    const result = defaultTabsFrom(edited, ['D', 'C', 'Gone']);
    expect(view(result)).toBe('D C -A -B');
    expect(result.every((t) => t.customLabel === null)).toBe(true);
  });
});

it('request bodies', () => {
  const two = [tab('A', { customLabel: { ja: 'あ', en: null } }), tab('B', { hidden: true })];
  expect(navigationBody(two)).toEqual({
    tabs: [
      { apiName: 'A', hidden: false, customLabel: { ja: 'あ', en: null } },
      { apiName: 'B', hidden: true, customLabel: null },
    ],
  });
  expect(defaultNavigationBody(two, false)).toEqual({
    allowPersonalization: false,
    tabs: [
      { apiName: 'A', hidden: false },
      { apiName: 'B', hidden: true },
    ],
  });
});
