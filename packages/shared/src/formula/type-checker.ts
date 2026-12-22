import type { BinaryExpression, FormulaNode } from './ast';
import { findFormulaPath, type FormulaGraph, formulaDependencyGraph } from './cycle';
import { fail, type FormulaError, FormulaFailure } from './errors';
import type { FormulaFunctionName } from './function-names';
import { FUNCTION_SIGNATURES } from './functions';
import { parseFormula } from './parser';
import { codePointLength } from './tokenizer';
import {
  fieldTypeLabel,
  type FormulaFieldMeta,
  type FormulaReturnType,
  type FormulaType,
  formulaTypeLabel,
  formulaTypeListLabel,
  formulaTypeOfField,
  formulaTypeOfReturnType,
} from './types';

/**
 * Formula type checker: AST + field metadata → the type of every node, or the
 * first error (unknown field, field type not allowed, wrong argument count or
 * type, operator on wrong types, circular reference, return type mismatch).
 */

export interface CheckFormulaOptions {
  /** Fields of the object (formula fields with their formula settings). */
  fields: readonly FormulaFieldMeta[];
  /** When given, the formula's result must fit this return type. */
  returnType?: FormulaReturnType;
  /**
   * API name of the formula field being created or changed: references to it
   * (directly or through other formula fields) are circular. Its old formula
   * in `fields`, if any, is ignored.
   */
  selfApiName?: string;
}

export interface CheckedFormula {
  ast: FormulaNode;
  /** Referenced fields: API names as defined in the metadata, once each, in order. */
  references: string[];
  /** Type of the formula's result. */
  resultType: FormulaType;
  /** Type of every node (used by the evaluator). */
  types: ReadonlyMap<FormulaNode, FormulaType>;
}

export type CheckFormulaResult =
  ({ ok: true } & CheckedFormula) | { ok: false; error: FormulaError };

const COMPARABLE: readonly FormulaType[] = ['number', 'text', 'date', 'datetime', 'time'];
const EQUATABLE: readonly FormulaType[] = [...COMPARABLE, 'boolean'];

const len = (node: FormulaNode) => node.end - node.start;

class TypeChecker {
  readonly types = new Map<FormulaNode, FormulaType>();
  readonly references: string[] = [];
  private readonly fieldsByName = new Map<string, FormulaFieldMeta>();
  private readonly self: string | undefined;
  private graph: FormulaGraph | undefined;

  constructor(private readonly options: CheckFormulaOptions) {
    for (const f of options.fields) this.fieldsByName.set(f.apiName.toLowerCase(), f);
    this.self = options.selfApiName?.toLowerCase();
  }

  check(node: FormulaNode, picklistAllowed = false): FormulaType {
    const type = this.typeOf(node, picklistAllowed);
    this.types.set(node, type);
    return type;
  }

  private typeOf(node: FormulaNode, picklistAllowed: boolean): FormulaType {
    switch (node.kind) {
      case 'number':
        return 'number';
      case 'string':
        return 'text';
      case 'boolean':
        return 'boolean';
      case 'null':
        return 'null';
      case 'field':
        return this.field(node, picklistAllowed);
      case 'unary': {
        const operand = this.check(node.operand);
        if (operand !== 'number' && operand !== 'null') {
          fail('FORMULA_UNARY_OPERAND_TYPE', node.start, 1, {
            operator: '-',
            operand: formulaTypeLabel(operand),
          });
        }
        return 'number';
      }
      case 'binary':
        return this.binary(node);
      case 'call':
        return this.call(node);
    }
  }

  private field(node: FormulaNode & { kind: 'field' }, picklistAllowed: boolean): FormulaType {
    const key = node.name.toLowerCase();
    if (key === this.self) this.circular(node, [key, key]);
    const field = this.fieldsByName.get(key);
    if (!field) fail('FORMULA_UNKNOWN_FIELD', node.start, len(node), { name: node.name });
    if (!this.references.includes(field.apiName)) this.references.push(field.apiName);

    const type = formulaTypeOfField(field);
    if (type === null) {
      fail('FORMULA_FIELD_NOT_ALLOWED', node.start, len(node), {
        name: field.apiName,
        type: fieldTypeLabel(field.type),
      });
    }
    if (type === 'picklist' && !picklistAllowed) {
      fail('FORMULA_PICKLIST_NOT_ALLOWED', node.start, len(node), { name: field.apiName });
    }
    if (field.type === 'formula' && this.self !== undefined) {
      this.graph ??= formulaDependencyGraph(this.options.fields, this.self);
      const path = findFormulaPath(this.graph, key, this.self);
      if (path) this.circular(node, [this.self, ...path]);
    }
    return type;
  }

  private circular(node: FormulaNode & { kind: 'field' }, path: string[]): never {
    const display = (name: string) =>
      name === this.self
        ? (this.options.selfApiName ?? name)
        : (this.fieldsByName.get(name)?.apiName ?? name);
    fail('FORMULA_CIRCULAR_REFERENCE', node.start, len(node), {
      name: display(node.name.toLowerCase()),
      path: path.map(display).join(' → '),
    });
  }

  private binary(node: BinaryExpression): FormulaType {
    const left = this.check(node.left);
    const right = this.check(node.right);
    const result = binaryResultType(node.operator, left, right);
    if (result === undefined) {
      fail('FORMULA_OPERAND_TYPE', node.operatorStart, node.operatorText.length, {
        operator: node.operatorText,
        left: formulaTypeLabel(left),
        right: formulaTypeLabel(right),
      });
    }
    return result;
  }

  private call(node: FormulaNode & { kind: 'call' }): FormulaType {
    const signature = FUNCTION_SIGNATURES[node.name as FormulaFunctionName];
    const count = node.args.length;
    if (count < signature.minArgs || count > signature.maxArgs) {
      fail('FORMULA_ARG_COUNT', node.start, len(node), {
        name: node.name,
        expected: argCountLabel(signature.minArgs, signature.maxArgs),
        actual: count,
      });
    }

    const argTypes: FormulaType[] = [];
    node.args.forEach((arg, index) => {
      const type = this.check(arg, signature.picklistArgs?.includes(index) ?? false);
      const accepted = signature.args(index);
      let expected: readonly FormulaType[];
      if (accepted === 'same') {
        // Must match the earlier value arguments (IF branches, BLANKVALUE).
        const previous = argTypes.slice(node.name === 'IF' ? 1 : 0).find((t) => t !== 'null');
        expected = previous === undefined ? [type] : [previous];
      } else {
        expected = accepted;
      }
      if (type !== 'null' && !expected.includes(type)) {
        fail('FORMULA_ARG_TYPE', arg.start, len(arg), {
          name: node.name,
          index: index + 1,
          expected: formulaTypeListLabel(expected),
          actual: formulaTypeLabel(type),
        });
      }
      argTypes.push(type);
    });
    return signature.returns(argTypes);
  }
}

/** Result type of a binary operator, or undefined when the operand types are not allowed. */
export function binaryResultType(
  operator: BinaryExpression['operator'],
  leftType: FormulaType,
  rightType: FormulaType,
): FormulaType | undefined {
  let l = leftType;
  let r = rightType;
  switch (operator) {
    case '+': {
      if (l === 'null' && r === 'null') return 'number';
      if (l === 'null') l = r === 'date' || r === 'datetime' ? 'number' : r;
      if (r === 'null') r = l === 'date' || l === 'datetime' ? 'number' : l;
      if (l === 'number' && r === 'number') return 'number';
      if (l === 'text' && r === 'text') return 'text';
      if ((l === 'date' || l === 'datetime') && r === 'number') return l;
      if (l === 'number' && (r === 'date' || r === 'datetime')) return r;
      return undefined;
    }
    case '-': {
      if (l === 'null' && r === 'null') return 'number';
      if (l === 'null') l = r;
      if (r === 'null') r = 'number';
      if (l === 'number' && r === 'number') return 'number';
      if ((l === 'date' || l === 'datetime') && r === 'number') return l;
      if ((l === 'date' && r === 'date') || (l === 'datetime' && r === 'datetime')) {
        return 'number';
      }
      return undefined;
    }
    case '*':
    case '/':
      return isOneOf(l, ['number']) && isOneOf(r, ['number']) ? 'number' : undefined;
    case '&':
      return isOneOf(l, ['text']) && isOneOf(r, ['text']) ? 'text' : undefined;
    case '&&':
    case '||':
      return isOneOf(l, ['boolean']) && isOneOf(r, ['boolean']) ? 'boolean' : undefined;
    case '=':
    case '<>':
      return sameKind(l, r, EQUATABLE) ? 'boolean' : undefined;
    case '<':
    case '>':
    case '<=':
    case '>=':
      return sameKind(l, r, COMPARABLE) ? 'boolean' : undefined;
  }
}

const isOneOf = (t: FormulaType, allowed: readonly FormulaType[]) =>
  t === 'null' || allowed.includes(t);

function sameKind(l: FormulaType, r: FormulaType, allowed: readonly FormulaType[]): boolean {
  if (!isOneOf(l, allowed) || !isOneOf(r, allowed)) return false;
  return l === 'null' || r === 'null' || l === r;
}

function argCountLabel(min: number, max: number) {
  if (min === max) {
    return { ja: `${min} 個`, en: `${min} argument${min === 1 ? '' : 's'}` };
  }
  return { ja: `${min} 個以上`, en: `at least ${min} argument${min === 1 ? '' : 's'}` };
}

/** Type-checks a parsed formula. */
export function checkFormulaAst(
  ast: FormulaNode,
  formulaLength: number,
  options: CheckFormulaOptions,
): CheckFormulaResult {
  try {
    const checker = new TypeChecker(options);
    const resultType = checker.check(ast);
    if (options.returnType !== undefined) {
      const expected = formulaTypeOfReturnType(options.returnType);
      if (resultType !== 'null' && resultType !== expected) {
        fail('FORMULA_RETURN_TYPE_MISMATCH', 0, formulaLength, {
          actual: formulaTypeLabel(resultType),
          expected: formulaTypeLabel(expected),
        });
      }
    }
    return { ok: true, ast, references: checker.references, resultType, types: checker.types };
  } catch (error) {
    if (error instanceof FormulaFailure) return { ok: false, error: error.error };
    throw error;
  }
}

/**
 * Parses and type-checks a formula against the object's fields: what
 * "Check Syntax" in the New Custom Field wizard runs.
 */
export function checkFormula(formula: string, options: CheckFormulaOptions): CheckFormulaResult {
  const parsed = parseFormula(formula);
  if (!parsed.ok) return parsed;
  return checkFormulaAst(parsed.ast, codePointLength(formula), options);
}
