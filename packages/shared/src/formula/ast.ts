/**
 * Formula AST. Every node keeps its code-point range in the source text
 * (`start` inclusive, `end` exclusive) so errors can point at it.
 */

export type BinaryOperator =
  '+' | '-' | '*' | '/' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=' | '&&' | '||';

interface NodeBase {
  start: number;
  end: number;
}

export interface NumberLiteral extends NodeBase {
  kind: 'number';
  value: number;
}

export interface StringLiteral extends NodeBase {
  kind: 'string';
  value: string;
}

export interface BooleanLiteral extends NodeBase {
  kind: 'boolean';
  value: boolean;
}

export interface NullLiteral extends NodeBase {
  kind: 'null';
}

export interface FieldRefNode extends NodeBase {
  kind: 'field';
  /** API name as written in the formula (matched ignoring case). */
  name: string;
}

export interface UnaryExpression extends NodeBase {
  kind: 'unary';
  operator: '-';
  operand: FormulaNode;
}

export interface BinaryExpression extends NodeBase {
  kind: 'binary';
  /** Normalized: `==` is stored as `=`, `!=` as `<>`. */
  operator: BinaryOperator;
  /** Operator as written (for messages). */
  operatorText: string;
  operatorStart: number;
  left: FormulaNode;
  right: FormulaNode;
}

export interface FunctionCall extends NodeBase {
  kind: 'call';
  /** Upper-case function name. */
  name: string;
  /** Name as written. */
  nameText: string;
  args: FormulaNode[];
}

export type FormulaNode =
  | NumberLiteral
  | StringLiteral
  | BooleanLiteral
  | NullLiteral
  | FieldRefNode
  | UnaryExpression
  | BinaryExpression
  | FunctionCall;
