import { describe, expect, it } from 'vitest';
import { filterLogicNode, type FilterLogicNode, parseFilterLogic } from './filter-logic';

/** Compact form of a tree: numbers are 1-based again. */
const show = (node: FilterLogicNode): string =>
  node.type === 'condition'
    ? String(node.index + 1)
    : `${node.type}(${node.children.map(show).join(',')})`;

describe('parseFilterLogic', () => {
  it.each([
    ['1', 1, '1'],
    ['1 AND 2 AND 3', 3, 'and(1,2,3)'],
    ['1 AND (2 OR 3)', 3, 'and(1,or(2,3))'],
    ['(1 OR 2) and (3 or 4)', 4, 'and(or(1,2),or(3,4))'],
    ['((1)) OR (2 AND (3 OR 1))', 3, 'or(1,and(2,or(3,1)))'],
    ['１　ＡＮＤ　（２　ｏｒ　３）', 3, 'and(1,or(2,3))'],
    ['10 AND 1 AND 2 AND 3 AND 4 AND 5 AND 6 AND 7 AND 8 AND 9', 10, 'and(10,1,2,3,4,5,6,7,8,9)'],
    ['1AND(2OR3)', 3, 'and(1,or(2,3))'],
  ])('reads %j', (logic, count, expected) => {
    const result = parseFilterLogic(logic, count);
    expect(result.ok && show(result.node)).toBe(expected);
  });

  it.each([
    ['1 AND 2 OR 3', 3, 'FILTER_LOGIC_MIXED_OPERATORS', 8],
    ['1 AND (2 OR 3', 3, 'FILTER_LOGIC_MISSING_PAREN', 6],
    ['1 AND 2)', 2, 'FILTER_LOGIC_UNEXPECTED_TOKEN', 7],
    ['1 2', 2, 'FILTER_LOGIC_UNEXPECTED_TOKEN', 2],
    ['AND 1', 1, 'FILTER_LOGIC_UNEXPECTED_TOKEN', 0],
    ['1 AND', 1, 'FILTER_LOGIC_UNEXPECTED_END', 5],
    ['()', 1, 'FILTER_LOGIC_UNEXPECTED_TOKEN', 1],
    ['1 AND 3', 2, 'FILTER_LOGIC_UNKNOWN_CONDITION', 6],
    ['0', 1, 'FILTER_LOGIC_UNKNOWN_CONDITION', 0],
    ['1 OR 2', 3, 'FILTER_LOGIC_UNUSED_CONDITION', 6],
    ['1 NOT 2', 2, 'FILTER_LOGIC_UNEXPECTED_CHARACTER', 2],
    ['1; drop table x', 1, 'FILTER_LOGIC_UNEXPECTED_CHARACTER', 1],
    ['1 && 2', 2, 'FILTER_LOGIC_UNEXPECTED_CHARACTER', 2],
    ['1 AND 😀', 1, 'FILTER_LOGIC_UNEXPECTED_CHARACTER', 6],
    ['('.repeat(300), 1, 'FILTER_LOGIC_TOO_LONG', 255],
  ])('refuses %j', (logic, count, code, position) => {
    const result = parseFilterLogic(logic, count);
    expect(result.ok ? null : result.error).toMatchObject({ code, position });
  });

  it('says where the problem is in both languages', () => {
    const result = parseFilterLogic('1 AND 9', 1);
    expect(result.ok ? null : result.error.message).toEqual({
      ja: '7文字目: 条件 9 はありません。',
      en: 'Character 7: There is no condition 9.',
    });
  });
});

describe('filterLogicNode', () => {
  it('joins every condition with AND when the logic is blank', () => {
    for (const logic of [null, '', '  ']) {
      const result = filterLogicNode(logic, 3);
      expect(result.ok && show(result.node)).toBe('and(1,2,3)');
    }
    const none = filterLogicNode(null, 0);
    expect(none.ok && show(none.node)).toBe('and()');
  });
});
