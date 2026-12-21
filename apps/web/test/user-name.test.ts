import { describe, expect, it } from 'vitest';
import { displayName, isCjkName, userInitials } from '../lib/user-name';

describe('userInitials', () => {
  it('uses first + last initials for Latin names', () => {
    expect(userInitials({ firstName: 'Kenta', lastName: 'Mori' })).toBe('KM');
  });

  it('upper-cases Latin initials', () => {
    expect(userInitials({ firstName: 'kenta', lastName: 'mori' })).toBe('KM');
  });

  it('uses the first character of the family name for Japanese kanji names', () => {
    expect(userInitials({ firstName: '健太', lastName: '森' })).toBe('森');
    expect(userInitials({ firstName: '太郎', lastName: '管理者' })).toBe('管');
  });

  it('treats kana names as CJK', () => {
    expect(userInitials({ firstName: 'はなこ', lastName: 'やまだ' })).toBe('や');
    expect(userInitials({ firstName: 'ケンタ', lastName: 'モリ' })).toBe('モ');
  });

  it('treats a name as CJK when only one part is CJK', () => {
    expect(userInitials({ firstName: 'Kenta', lastName: '森' })).toBe('森');
  });

  it('keeps surrogate-pair kanji whole', () => {
    expect(userInitials({ firstName: '太郎', lastName: '𠮷田' })).toBe('𠮷');
  });

  it('handles a missing first name', () => {
    expect(userInitials({ firstName: null, lastName: 'Mori' })).toBe('M');
    expect(userInitials({ firstName: null, lastName: '森' })).toBe('森');
  });

  it('falls back to the first name when the family name is blank', () => {
    expect(userInitials({ firstName: '健太', lastName: '  ' })).toBe('健');
  });

  it('returns "?" for an empty name', () => {
    expect(userInitials({ firstName: null, lastName: '' })).toBe('?');
  });

  it('ignores surrounding whitespace', () => {
    expect(userInitials({ firstName: '  Kenta ', lastName: ' Mori ' })).toBe('KM');
  });
});

describe('displayName', () => {
  it('writes CJK names family name first', () => {
    expect(displayName({ firstName: '健太', lastName: '森' })).toBe('森 健太');
  });

  it('writes Latin names first name first', () => {
    expect(displayName({ firstName: 'Kenta', lastName: 'Mori' })).toBe('Kenta Mori');
  });

  it('omits a missing first name', () => {
    expect(displayName({ firstName: null, lastName: '森' })).toBe('森');
    expect(displayName({ firstName: '', lastName: 'Mori' })).toBe('Mori');
  });
});

describe('isCjkName', () => {
  it('detects kanji, hiragana and katakana', () => {
    expect(isCjkName({ firstName: null, lastName: '森' })).toBe(true);
    expect(isCjkName({ firstName: null, lastName: 'もり' })).toBe(true);
    expect(isCjkName({ firstName: null, lastName: 'モリ' })).toBe(true);
    expect(isCjkName({ firstName: 'Kenta', lastName: 'Mori' })).toBe(false);
  });
});
