import { describe, expect, it } from 'vitest';
import { canSuggest, normalizeSearchText, searchWords } from './search';

describe('normalizeSearchText', () => {
  it.each([
    ['ＡＢＣ０１２', 'abc012'],
    ['ｱｲｳ', 'あいう'],
    ['ｶﾞｷﾞﾊﾟ', 'がぎぱ'],
    ['サクラ商事', 'さくら商事'],
    ['さくら商事', 'さくら商事'],
    ['ァヴヵヶ', 'ぁゔゕゖ'],
    // The long vowel mark is not changed.
    ['スーパー', 'すーぱー'],
    ['ｻｰﾊﾞｰ', 'さーばー'],
    ['㈱さくら', '(株)さくら'],
    ['Sakura@Example.JP', 'sakura@example.jp'],
    ['ΟΔΟΣ', 'οδοσ'],
    ['İ', 'i'],
    ['𠮷野家😀', '𠮷野家😀'],
    ['', ''],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeSearchText(input)).toBe(expected);
  });

  it('is idempotent', () => {
    const once = normalizeSearchText('ｻｸﾗ　ＡＢＣ ヴ');
    expect(normalizeSearchText(once)).toBe(once);
  });
});

describe('searchWords', () => {
  it('splits at half- and full-width spaces and drops duplicates', () => {
    expect(searchWords('  さくら　東京 サクラ ')).toEqual(['さくら', '東京']);
    expect(searchWords(' 　 ')).toEqual([]);
  });
});

describe('canSuggest', () => {
  it('needs two characters (not UTF-16 units)', () => {
    expect(canSuggest('林')).toBe(false);
    expect(canSuggest('𠮷')).toBe(false);
    expect(canSuggest(' a ')).toBe(false);
    expect(canSuggest('商事')).toBe(true);
  });
});
