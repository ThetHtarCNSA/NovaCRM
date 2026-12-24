import { describe, expect, it } from 'vitest';
import {
  NAV_LABEL_MAX_LENGTH,
  updateDefaultNavigationSchema,
  updateNavigationSchema,
} from './navigation';

const tab = (customLabel?: unknown) => ({ apiName: 'Account', hidden: false, customLabel });
const parsedLabel = (customLabel?: unknown) =>
  updateNavigationSchema.parse({ tabs: [tab(customLabel)] }).tabs[0]!.customLabel;

describe('updateNavigationSchema', () => {
  it('trims custom labels; blank = the object label', () => {
    expect(parsedLabel({ ja: ' 顧客 ', en: '  ' })).toEqual({ ja: '顧客', en: null });
    expect(parsedLabel({ ja: '', en: null })).toBeNull();
    expect(parsedLabel(null)).toBeNull();
    expect(parsedLabel()).toBeNull();
  });

  it('refuses labels that are too long', () => {
    const label = { ja: 'あ'.repeat(NAV_LABEL_MAX_LENGTH + 1), en: null };
    const result = updateNavigationSchema.safeParse({ tabs: [tab(label)] });
    expect(result.error?.issues[0]?.path).toEqual(['tabs', 0, 'customLabel', 'ja']);
  });

  it('refuses the same object twice', () => {
    for (const result of [
      updateNavigationSchema.safeParse({ tabs: [tab(), tab()] }),
      updateDefaultNavigationSchema.safeParse({
        allowPersonalization: true,
        tabs: [
          { apiName: 'Lead', hidden: false },
          { apiName: 'Lead', hidden: true },
        ],
      }),
    ]) {
      expect(result.error?.issues[0]).toMatchObject({
        path: ['tabs', 1, 'apiName'],
        params: { code: 'FIELD_DUPLICATE' },
      });
    }
  });
});
