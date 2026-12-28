import type { LocalizedText } from './field-types';

/*
 * Filter logic of list views (milestone 6-E; reports in 6-F): "1 AND (2 OR 3)".
 * Numbers are the 1-based positions of the conditions. Tokenizer + recursive
 * descent parser (never eval). As in Salesforce, AND and OR may only be mixed
 * with parentheses, and every condition must be used.
 */

export const FILTER_LOGIC_MAX_LENGTH = 255;

export type FilterLogicNode =
  | { type: 'condition'; /** 0-based. */ index: number }
  | { type: 'and' | 'or'; children: FilterLogicNode[] };

export type FilterLogicErrorCode =
  | 'FILTER_LOGIC_TOO_LONG'
  | 'FILTER_LOGIC_UNEXPECTED_CHARACTER'
  | 'FILTER_LOGIC_UNEXPECTED_TOKEN'
  | 'FILTER_LOGIC_UNEXPECTED_END'
  | 'FILTER_LOGIC_MISSING_PAREN'
  | 'FILTER_LOGIC_MIXED_OPERATORS'
  | 'FILTER_LOGIC_UNKNOWN_CONDITION'
  | 'FILTER_LOGIC_UNUSED_CONDITION';

export interface FilterLogicError {
  code: FilterLogicErrorCode;
  /** 0-based position of the problem in the text (messages show it 1-based). */
  position: number;
  message: LocalizedText;
}

export type FilterLogicResult =
  { ok: true; node: FilterLogicNode } | { ok: false; error: FilterLogicError };

type Token = {
  kind: 'number' | 'and' | 'or' | 'open' | 'close' | 'end';
  text: string;
  position: number;
};

class LogicError extends Error {
  constructor(readonly error: FilterLogicError) {
    super(error.code);
  }
}

function fail(code: FilterLogicErrorCode, position: number, ja: string, en: string): never {
  throw new LogicError({
    code,
    position,
    message: { ja: `${position + 1}文字目: ${ja}`, en: `Character ${position + 1}: ${en}` },
  });
}

/** Full-width １ ＡＮＤ （ ） are accepted: they are easily typed with a Japanese IME. */
const halfWidth = (text: string) =>
  text
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ');

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\s+|\d+|[a-z]+|[()]/iy;
  let position = 0;
  while (position < text.length) {
    pattern.lastIndex = position;
    const part = pattern.exec(text)?.[0];
    const word = part?.toLowerCase();
    if (
      part === undefined ||
      word === undefined ||
      (/^[a-z]/.test(word) && !/^(and|or)$/.test(word))
    ) {
      const shown = part ?? String.fromCodePoint(text.codePointAt(position)!);
      fail(
        'FILTER_LOGIC_UNEXPECTED_CHARACTER',
        position,
        `「${shown}」は使用できません。番号、AND、OR、( ) を使用してください。`,
        `"${shown}" is not allowed. Use numbers, AND, OR and ( ).`,
      );
    }
    if (part.trim() !== '') {
      const kind =
        word === 'and' || word === 'or'
          ? word
          : part === '('
            ? 'open'
            : part === ')'
              ? 'close'
              : 'number';
      tokens.push({ kind, text: part, position });
    }
    position += part.length;
  }
  tokens.push({ kind: 'end', text: '', position: text.length });
  return tokens;
}

class Parser {
  private at = 0;
  readonly used = new Set<number>();

  constructor(
    private readonly tokens: Token[],
    private readonly count: number,
  ) {}

  parse(): FilterLogicNode {
    const node = this.group();
    const rest = this.peek();
    if (rest.kind !== 'end') this.unexpected(rest);
    return node;
  }

  private peek(): Token {
    return this.tokens[this.at]!;
  }

  private group(): FilterLogicNode {
    const children = [this.operand()];
    let operator: 'and' | 'or' | null = null;
    for (;;) {
      const token = this.peek();
      if (token.kind !== 'and' && token.kind !== 'or') break;
      if (operator !== null && operator !== token.kind) {
        fail(
          'FILTER_LOGIC_MIXED_OPERATORS',
          token.position,
          'AND と OR を混在させる場合は ( ) で囲んでください（例: 1 AND (2 OR 3)）。',
          'Use parentheses when you mix AND and OR, e.g. 1 AND (2 OR 3).',
        );
      }
      operator = token.kind;
      this.at += 1;
      children.push(this.operand());
    }
    return operator === null ? children[0]! : { type: operator, children };
  }

  private operand(): FilterLogicNode {
    const token = this.peek();
    if (token.kind === 'open') {
      this.at += 1;
      const node = this.group();
      const close = this.peek();
      if (close.kind === 'end') {
        fail(
          'FILTER_LOGIC_MISSING_PAREN',
          token.position,
          '「(」に対応する「)」がありません。',
          'This "(" has no matching ")".',
        );
      }
      if (close.kind !== 'close') this.unexpected(close);
      this.at += 1;
      return node;
    }
    if (token.kind !== 'number') this.unexpected(token);
    const number = Number(token.text);
    if (number < 1 || number > this.count) {
      fail(
        'FILTER_LOGIC_UNKNOWN_CONDITION',
        token.position,
        `条件 ${token.text} はありません。`,
        `There is no condition ${token.text}.`,
      );
    }
    this.at += 1;
    this.used.add(number - 1);
    return { type: 'condition', index: number - 1 };
  }

  private unexpected(token: Token): never {
    if (token.kind === 'end') {
      fail(
        'FILTER_LOGIC_UNEXPECTED_END',
        token.position,
        '式が途中で終わっています。',
        'The filter logic is incomplete.',
      );
    }
    fail(
      'FILTER_LOGIC_UNEXPECTED_TOKEN',
      token.position,
      `「${token.text}」の位置が正しくありません。`,
      `"${token.text}" is not expected here.`,
    );
  }
}

/** Parses the logic over `count` conditions (1-based numbers in the text). */
export function parseFilterLogic(logic: string, count: number): FilterLogicResult {
  try {
    if (logic.length > FILTER_LOGIC_MAX_LENGTH) {
      fail(
        'FILTER_LOGIC_TOO_LONG',
        FILTER_LOGIC_MAX_LENGTH,
        `${FILTER_LOGIC_MAX_LENGTH}文字以内で入力してください。`,
        `Must be ${FILTER_LOGIC_MAX_LENGTH} characters or fewer.`,
      );
    }
    const text = halfWidth(logic);
    const parser = new Parser(tokenize(text), count);
    const node = parser.parse();
    for (let i = 0; i < count; i += 1) {
      if (parser.used.has(i)) continue;
      fail(
        'FILTER_LOGIC_UNUSED_CONDITION',
        text.length,
        `条件 ${i + 1} が使用されていません。`,
        `Condition ${i + 1} is not used.`,
      );
    }
    return { ok: true, node };
  } catch (error) {
    if (error instanceof LogicError) return { ok: false, error: error.error };
    throw error;
  }
}

/** The logic to run: the text's, or every condition joined with AND when it is blank. */
export function filterLogicNode(logic: string | null, count: number): FilterLogicResult {
  if (logic?.trim()) return parseFilterLogic(logic, count);
  return {
    ok: true,
    node: {
      type: 'and',
      children: Array.from({ length: count }, (_, index) => ({ type: 'condition', index })),
    },
  };
}
