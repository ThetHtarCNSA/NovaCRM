import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import ja from '../messages/ja.json';

/** Collects dotted keys of a nested messages object, e.g. "Home.heading". */
function keysOf(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return value && typeof value === 'object'
      ? keysOf(value as Record<string, unknown>, path)
      : [path];
  });
}

describe('i18n messages', () => {
  it('ja.json and en.json have the same keys', () => {
    expect(keysOf(en).sort()).toEqual(keysOf(ja).sort());
  });

  it('has no empty translations', () => {
    for (const messages of [ja, en]) {
      const empty = keysOf(messages).filter((key) => {
        const value = key
          .split('.')
          .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], messages);
        return typeof value !== 'string' || value.trim() === '';
      });
      expect(empty).toEqual([]);
    }
  });
});
