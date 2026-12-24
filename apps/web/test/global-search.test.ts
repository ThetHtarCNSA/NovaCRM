import type { SearchObject } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import { moveActive, recentOptions, searchPath, suggestGroups } from '../lib/global-search';

const object: SearchObject = {
  apiName: 'Account',
  labelJa: '取引先',
  labelEn: 'Account',
  pluralJa: '取引先',
  pluralEn: 'Accounts',
  color: null,
};

describe('searchPath', () => {
  it('encodes the trimmed query', () => {
    expect(searchPath(' さくら & a ')).toBe(`/search?q=${encodeURIComponent('さくら')}+%26+a`);
  });
});

describe('dropdown options', () => {
  it('link to the records', () => {
    const match = { fieldApiName: 'Phone', labelJa: '電話', labelEn: 'Phone', display: '03' };
    const [group] = suggestGroups({
      groups: [{ object, hits: [{ id: 'r1', name: 'さくら', match }] }],
    });
    expect(group!.options[0]).toMatchObject({ href: '/o/Account/r1', hint: match });
    expect(
      recentOptions({ records: [{ object, id: 'r2', name: 'B', viewedAt: '' }] })[0],
    ).toMatchObject({ href: '/o/Account/r2', hint: null });
  });
});

describe('moveActive', () => {
  it('goes round through "nothing chosen"', () => {
    expect(moveActive(-1, 1, 3)).toBe(0);
    expect(moveActive(2, 1, 3)).toBe(-1);
    expect(moveActive(0, -1, 3)).toBe(-1);
    expect(moveActive(-1, -1, 3)).toBe(2);
    expect(moveActive(-1, 1, 0)).toBe(-1);
  });
});
