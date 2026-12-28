import { describe, expect, it } from 'vitest';
import {
  apiListQuery,
  type ListState,
  listCell,
  listHref,
  listHrefAt,
  relatedListPath,
  MAX_CURSOR_HISTORY_CHARS,
  nextPageState,
  pageNumber,
  parseListState,
  previousPageState,
  safeExternalUrl,
  sortState,
} from '../lib/record-list';

const base: ListState = {
  view: null,
  display: 'table',
  group: null,
  sum: null,
  q: '',
  sort: null,
  dir: 'desc',
  cursors: [],
  skip: 0,
};

describe('list state in the URL', () => {
  it('parses defaults and ignores bad values', () => {
    expect(parseListState({})).toEqual(base);
    expect(
      parseListState({ q: '  さくら ', sort: 'Amount', dir: 'up', c: 'abc~bad!~d-e_f', skip: '2' }),
    ).toEqual({
      ...base,
      q: 'さくら',
      sort: 'Amount',
      dir: 'asc',
      cursors: ['abc', 'd-e_f'],
      skip: 2,
    });
    // skip without cursors means nothing.
    expect(parseListState({ skip: '3' }).skip).toBe(0);
  });

  it('round-trips through the href', () => {
    const state: ListState = {
      ...base,
      q: 'a&b',
      sort: 'Name',
      dir: 'desc',
      cursors: ['x', 'y'],
      skip: 1,
    };
    const href = listHref('Account', state);
    expect(href).toBe('/o/Account?q=a%26b&sort=Name&dir=desc&c=x%7Ey&skip=1');
    const params = Object.fromEntries(new URL(href, 'http://h').searchParams);
    expect(parseListState(params)).toEqual(state);
    expect(listHref('Account', base)).toBe('/o/Account');
    const board: ListState = { ...base, view: 'mine', display: 'kanban', group: 'G', sum: 'S' };
    const boardHref = listHref('Account', board);
    expect(boardHref).toBe('/o/Account?view=mine&display=kanban&group=G&sum=S');
    expect(parseListState(Object.fromEntries(new URL(boardHref, 'http://h').searchParams))).toEqual(
      board,
    );
  });

  it('a related list keeps the same state under its own path', () => {
    const path = relatedListPath('Account', 'a b', 'Proj__c', 'Account__c');
    expect(path).toBe('/o/Account/a%20b/related/Proj__c/Account__c');
    expect(listHrefAt(path, { ...base, q: 'x' })).toBe(`${path}?q=x`);
  });

  it('builds the API query of the current page', () => {
    const state: ListState = {
      ...base,
      q: 'x',
      sort: 'Amount',
      dir: 'asc',
      cursors: ['c1', 'c2'],
      skip: 0,
    };
    expect(apiListQuery(state, 'en', 50)).toBe(
      'limit=50&locale=en&q=x&sort=Amount&dir=asc&cursor=c2',
    );
    expect(apiListQuery(base, 'ja', 50)).toBe('limit=50&locale=ja');
    expect(apiListQuery({ ...base, view: 'mine' }, 'ja', 50)).toBe('limit=50&locale=ja&view=mine');
  });
});

describe('cursor history (次へ / 前へ)', () => {
  it('next pushes, previous pops, back to the first page', () => {
    const p2 = nextPageState(base, 'c1');
    const p3 = nextPageState(p2, 'c2');
    expect(p3.cursors).toEqual(['c1', 'c2']);
    expect(pageNumber(p3)).toBe(3);
    expect(previousPageState(p3)).toEqual(p2);
    expect(previousPageState(p2)).toEqual(base);
    expect(previousPageState(base)).toBeNull();
  });

  it('keeps the URL short by dropping the oldest cursors', () => {
    const long = 'a'.repeat(2500);
    let state = base;
    for (let i = 0; i < 4; i++) state = nextPageState(state, `${long}${i}`);
    expect(state.cursors.join('~').length).toBeLessThanOrEqual(MAX_CURSOR_HISTORY_CHARS);
    expect(state.skip).toBe(2);
    expect(pageNumber(state)).toBe(5);
    const p4 = previousPageState(state)!;
    expect(pageNumber(p4)).toBe(4);
    // The oldest page left: its previous cursor is gone, so 前へ goes to page 1.
    expect(previousPageState(p4)).toMatchObject({ cursors: [], skip: 0 });
  });

  it('sorting starts again from the first page and flips direction', () => {
    const paged = nextPageState({ ...base, q: 'x' }, 'c1');
    expect(sortState(paged, 'Name')).toEqual({ ...base, q: 'x', sort: 'Name', dir: 'asc' });
    const asc = sortState(base, 'Name');
    expect(sortState(asc, 'Name').dir).toBe('desc');
    expect(sortState(sortState(asc, 'Name'), 'Name').dir).toBe('asc');
    expect(sortState(asc, 'Amount').dir).toBe('asc');
  });
});

describe('list cells', () => {
  const rec = (
    fields: Record<
      string,
      {
        value: unknown;
        display: string | null;
        error?: { code: string; message: { ja: string; en: string } };
      }
    >,
  ) => ({
    id: 'r1',
    name: 'Acme',
    fields,
  });
  const field = (apiName: string, type: string, extra = {}) =>
    ({ apiName, type, isNameField: false, relatedObject: null, ...extra }) as Parameters<
      typeof listCell
    >[2];

  it('links the record name to the record', () => {
    expect(
      listCell('Account', rec({ Name: { value: 'Acme', display: 'Acme' } }), {
        ...field('Name', 'text'),
        isNameField: true,
      }),
    ).toEqual({ kind: 'record', text: 'Acme', href: '/o/Account/r1' });
  });

  it('links lookups only when the related object is readable', () => {
    const value = { Acc: { value: 'a1', display: '株式会社A' } };
    const related = { apiName: 'Account', labelJa: '取引先', labelEn: 'Account', readable: true };
    expect(
      listCell('Contact', rec(value), field('Acc', 'lookup', { relatedObject: related })),
    ).toEqual({ kind: 'record', text: '株式会社A', href: '/o/Account/a1' });
    expect(
      listCell(
        'Contact',
        rec({ Acc: { value: 'a1', display: null } }),
        field('Acc', 'lookup', { relatedObject: { ...related, readable: false } }),
      ),
    ).toEqual({ kind: 'empty' });
  });

  it('URL and email cells link outward; unsafe URLs stay text', () => {
    expect(
      listCell(
        'X',
        rec({ U: { value: 'example.co.jp', display: 'example.co.jp' } }),
        field('U', 'url'),
      ),
    ).toEqual({ kind: 'external', text: 'example.co.jp', href: 'https://example.co.jp/' });
    expect(
      listCell(
        'X',
        rec({ U: { value: 'javascript:alert(1)', display: 'javascript:alert(1)' } }),
        field('U', 'url'),
      ),
    ).toEqual({ kind: 'text', text: 'javascript:alert(1)' });
    expect(
      listCell('X', rec({ E: { value: 'a@b.jp', display: 'a@b.jp' } }), field('E', 'email')),
    ).toEqual({ kind: 'external', text: 'a@b.jp', href: 'mailto:a@b.jp' });
  });

  it('blank values are empty', () => {
    expect(listCell('X', rec({}), field('T', 'text'))).toEqual({ kind: 'empty' });
  });

  it('safeExternalUrl accepts http(s) only', () => {
    expect(safeExternalUrl('http://a.jp/x')).toBe('http://a.jp/x');
    expect(safeExternalUrl('data:text/html,x')).toBeNull();
    expect(safeExternalUrl(42)).toBeNull();
  });
});

describe('formula cells (Milestone 5-C)', () => {
  const field = {
    apiName: 'F__c',
    type: 'formula',
    isNameField: false,
    relatedObject: null,
  } as Parameters<typeof listCell>[2];

  it('show the value like any text, and #Error! with the reason', () => {
    expect(
      listCell(
        'X',
        { id: 'r', name: 'n', fields: { F__c: { value: '10', display: '¥10' } } },
        field,
      ),
    ).toEqual({ kind: 'text', text: '¥10' });
    const message = { ja: '0 で除算しています。', en: 'Division by zero.' };
    expect(
      listCell(
        'X',
        {
          id: 'r',
          name: 'n',
          fields: {
            F__c: {
              value: null,
              display: '#Error!',
              error: { code: 'FORMULA_DIVIDE_BY_ZERO', message },
            },
          },
        },
        field,
      ),
    ).toEqual({ kind: 'error', text: '#Error!', message });
  });
});
