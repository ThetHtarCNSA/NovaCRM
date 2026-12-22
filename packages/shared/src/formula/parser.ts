import type { BinaryOperator, FormulaNode } from './ast';
import { fail, type FormulaError, FormulaFailure } from './errors';
import { FORMULA_FUNCTION_NAMES } from './function-names';
import { FORMULA_MAX_DEPTH, TOO_COMPLEX_PARAMS, type Token, tokenize } from './tokenizer';

/**
 * Formula parser: tokens → AST (Pratt / precedence climbing).
 *
 * Precedence, lowest first (all binary operators are left-associative):
 *   1  ||
 *   2  &&
 *   3  =  ==  <>  !=
 *   4  <  >  <=  >=
 *   5  +  -  &
 *   6  *  /
 *   7  unary -
 * Function names, TRUE, FALSE and NULL are matched ignoring case.
 */

const BINDING_POWER: Readonly<Record<string, number>> = {
  '||': 1,
  '&&': 2,
  '=': 3,
  '==': 3,
  '<>': 3,
  '!=': 3,
  '<': 4,
  '>': 4,
  '<=': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '&': 5,
  '*': 6,
  '/': 6,
};
const UNARY_BINDING_POWER = 7;

const NORMALIZED: Readonly<Record<string, BinaryOperator>> = { '==': '=', '!=': '<>' };

const FUNCTIONS: ReadonlySet<string> = new Set(FORMULA_FUNCTION_NAMES);

const COMMA_OR_PAREN = { ja: ',」または「)', en: '," or ")' };

class Parser {
  private index = 0;
  private depth = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): FormulaNode {
    const node = this.expression(0);
    const next = this.peek();
    if (next.kind !== 'eof') this.unexpected(next);
    return node;
  }

  private peek(): Token {
    return this.tokens[this.index]!;
  }

  private next(): Token {
    const token = this.tokens[this.index]!;
    if (token.kind !== 'eof') this.index += 1;
    return token;
  }

  private unexpected(token: Token): never {
    if (token.kind === 'eof') fail('FORMULA_UNEXPECTED_END', token.start, 0);
    fail('FORMULA_UNEXPECTED_TOKEN', token.start, token.end - token.start, { found: token.text });
  }

  private enter(token: Token): void {
    this.depth += 1;
    if (this.depth > FORMULA_MAX_DEPTH) {
      fail('FORMULA_TOO_COMPLEX', token.start, token.end - token.start, TOO_COMPLEX_PARAMS);
    }
  }

  private leave(): void {
    this.depth -= 1;
  }

  private expression(minPower: number): FormulaNode {
    let left = this.prefix();
    for (;;) {
      const token = this.peek();
      if (token.kind !== 'operator') return left;
      const power = BINDING_POWER[token.text]!;
      if (power <= minPower) return left;
      this.next();
      const right = this.expression(power);
      left = {
        kind: 'binary',
        operator: NORMALIZED[token.text] ?? (token.text as BinaryOperator),
        operatorText: token.text,
        operatorStart: token.start,
        left,
        right,
        start: left.start,
        end: right.end,
      };
    }
  }

  private prefix(): FormulaNode {
    const token = this.next();
    switch (token.kind) {
      case 'number':
        return { kind: 'number', value: token.value!, start: token.start, end: token.end };
      case 'string':
        return { kind: 'string', value: token.text, start: token.start, end: token.end };
      case 'identifier':
        return this.identifier(token);
      case '(': {
        this.enter(token);
        const inner = this.expression(0);
        this.closeParen(token, 'paren');
        this.leave();
        // Keep the parentheses in the range so errors cover "(a + b)".
        return { ...inner, start: token.start, end: this.tokens[this.index - 1]!.end };
      }
      case 'operator': {
        if (token.text !== '-') this.unexpected(token);
        this.enter(token);
        const operand = this.expression(UNARY_BINDING_POWER);
        this.leave();
        return { kind: 'unary', operator: '-', operand, start: token.start, end: operand.end };
      }
      default:
        this.unexpected(token);
    }
  }

  private identifier(token: Token): FormulaNode {
    const upper = token.text.toUpperCase();
    if (this.peek().kind === '(') {
      if (!FUNCTIONS.has(upper)) {
        fail('FORMULA_UNKNOWN_FUNCTION', token.start, token.end - token.start, {
          name: token.text,
        });
      }
      const open = this.next();
      this.enter(open);
      const args: FormulaNode[] = [];
      if (this.peek().kind === ')') {
        this.next();
      } else {
        for (;;) {
          args.push(this.expression(0));
          if (this.peek().kind === ',') {
            this.next();
            continue;
          }
          this.closeParen(open, 'call');
          break;
        }
      }
      this.leave();
      return {
        kind: 'call',
        name: upper,
        nameText: token.text,
        args,
        start: token.start,
        end: this.tokens[this.index - 1]!.end,
      };
    }
    if (upper === 'TRUE' || upper === 'FALSE') {
      return { kind: 'boolean', value: upper === 'TRUE', start: token.start, end: token.end };
    }
    if (upper === 'NULL') return { kind: 'null', start: token.start, end: token.end };
    return { kind: 'field', name: token.text, start: token.start, end: token.end };
  }

  /** Consumes the `)` that closes `open`. */
  private closeParen(open: Token, context: 'paren' | 'call'): void {
    const token = this.peek();
    if (token.kind === ')') {
      this.next();
      return;
    }
    if (token.kind === 'eof') fail('FORMULA_UNCLOSED_PAREN', open.start, 1);
    fail('FORMULA_EXPECTED_TOKEN', token.start, token.end - token.start, {
      expected: context === 'call' ? COMMA_OR_PAREN : ')',
      found: token.text,
    });
  }
}

export type ParseResult =
  { ok: true; ast: FormulaNode; references: string[] } | { ok: false; error: FormulaError };

/** Parses a formula (syntax only: no field metadata needed). */
export function parseFormula(formula: string): ParseResult {
  try {
    const ast = new Parser(tokenize(formula)).parse();
    return { ok: true, ast, references: fieldReferences(ast) };
  } catch (error) {
    if (error instanceof FormulaFailure) return { ok: false, error: error.error };
    throw error;
  }
}

/** Field references of an AST: API names as written, once each (ignoring case), in order. */
export function fieldReferences(ast: FormulaNode): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const visit = (node: FormulaNode): void => {
    switch (node.kind) {
      case 'field': {
        const key = node.name.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          out.push(node.name);
        }
        return;
      }
      case 'unary':
        visit(node.operand);
        return;
      case 'binary':
        visit(node.left);
        visit(node.right);
        return;
      case 'call':
        node.args.forEach(visit);
        return;
      default:
        return;
    }
  };
  visit(ast);
  return out;
}
