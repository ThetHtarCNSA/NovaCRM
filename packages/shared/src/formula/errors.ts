import type { LocalizedText } from '../field-types';

/**
 * Formula errors: a stable code, the position of the problem and a message in
 * both product languages (ja / en).
 *
 * Positions and lengths count Unicode code points (not UTF-16 units or bytes),
 * so `"株式会社" & X__c` reports X__c at position 9 — the same number a user
 * counts on screen. `position` is 0-based; messages show it 1-based
 * ("3文字目" / "Character 3").
 */
export const FORMULA_ERROR_CODES = [
  // Syntax (tokenizer / parser)
  'FORMULA_EMPTY',
  'FORMULA_TOO_COMPLEX',
  'FORMULA_FULLWIDTH_CHARACTER',
  'FORMULA_UNEXPECTED_CHARACTER',
  'FORMULA_UNCLOSED_STRING',
  'FORMULA_UNCLOSED_PAREN',
  'FORMULA_UNEXPECTED_TOKEN',
  'FORMULA_UNEXPECTED_END',
  'FORMULA_EXPECTED_TOKEN',
  'FORMULA_UNKNOWN_FUNCTION',
  // Field references and types (type checker)
  'FORMULA_UNKNOWN_FIELD',
  'FORMULA_UNKNOWN_RELATIONSHIP',
  'FORMULA_RELATIONSHIP_NAME_REQUIRED',
  'FORMULA_RELATIONSHIP_TOO_DEEP',
  'FORMULA_FIELD_NOT_ALLOWED',
  'FORMULA_PICKLIST_NOT_ALLOWED',
  'FORMULA_ARG_COUNT',
  'FORMULA_ARG_TYPE',
  'FORMULA_OPERAND_TYPE',
  'FORMULA_UNARY_OPERAND_TYPE',
  'FORMULA_RETURN_TYPE_MISMATCH',
  'FORMULA_CIRCULAR_REFERENCE',
  // Runtime (evaluator); the value of the formula is blank (Salesforce: #Error!)
  'FORMULA_DIVIDE_BY_ZERO',
  'FORMULA_INVALID_NUMBER_TEXT',
  'FORMULA_DATE_OUT_OF_RANGE',
] as const;

export type FormulaErrorCode = (typeof FORMULA_ERROR_CODES)[number];

/** Message parameter: plain, or already given per language. */
export type FormulaErrorParam = string | number | LocalizedText;
export type FormulaErrorParams = Record<string, FormulaErrorParam>;

export interface FormulaError {
  code: FormulaErrorCode;
  /** 0-based code-point position of the problem in the formula text. */
  position: number;
  /** Length of the problem in code points (at least 1, 0 at the end of the text). */
  length: number;
  params: FormulaErrorParams;
  message: LocalizedText;
}

/** Errors found before evaluation: the formula cannot be saved. */
export const FORMULA_SYNTAX_ERROR_CODES: readonly FormulaErrorCode[] = [
  'FORMULA_EMPTY',
  'FORMULA_TOO_COMPLEX',
  'FORMULA_FULLWIDTH_CHARACTER',
  'FORMULA_UNEXPECTED_CHARACTER',
  'FORMULA_UNCLOSED_STRING',
  'FORMULA_UNCLOSED_PAREN',
  'FORMULA_UNEXPECTED_TOKEN',
  'FORMULA_UNEXPECTED_END',
  'FORMULA_EXPECTED_TOKEN',
  'FORMULA_UNKNOWN_FUNCTION',
];

const MESSAGES: Record<FormulaErrorCode, LocalizedText> = {
  FORMULA_EMPTY: { ja: '数式を入力してください。', en: 'Enter a formula.' },
  FORMULA_TOO_COMPLEX: {
    ja: '数式が長すぎるか、入れ子が深すぎます（最大 {max} 文字、入れ子 {depth} 階層まで）。',
    en: 'The formula is too long or too deeply nested (max {max} characters, {depth} levels).',
  },
  FORMULA_FULLWIDTH_CHARACTER: {
    ja: '半角で入力してください（{found} → {expected}）',
    en: 'Use half-width characters ({found} → {expected})',
  },
  FORMULA_UNEXPECTED_CHARACTER: {
    ja: '使用できない文字「{found}」があります。',
    en: 'Unexpected character "{found}".',
  },
  FORMULA_UNCLOSED_STRING: {
    ja: '文字列が閉じられていません（{quote} が必要です）。',
    en: 'The text string is not closed (missing {quote}).',
  },
  FORMULA_UNCLOSED_PAREN: {
    ja: '「(」に対応する「)」がありません。',
    en: '"(" is not closed (missing ")").',
  },
  FORMULA_UNEXPECTED_TOKEN: {
    ja: '「{found}」はここでは使用できません。',
    en: 'Unexpected "{found}".',
  },
  FORMULA_UNEXPECTED_END: {
    ja: '数式が途中で終わっています。',
    en: 'The formula ends unexpectedly.',
  },
  FORMULA_EXPECTED_TOKEN: {
    ja: '「{expected}」が必要ですが、「{found}」があります。',
    en: 'Expected "{expected}" but found "{found}".',
  },
  FORMULA_UNKNOWN_FUNCTION: {
    ja: '関数「{name}」は存在しません。',
    en: 'Unknown function {name}.',
  },
  FORMULA_UNKNOWN_FIELD: {
    ja: '項目「{name}」は存在しません。',
    en: 'Unknown field {name}.',
  },
  FORMULA_UNKNOWN_RELATIONSHIP: {
    ja: 'リレーション「{name}」は{object}に存在しません。',
    en: 'Unknown relationship {name} on {object}.',
  },
  FORMULA_RELATIONSHIP_NAME_REQUIRED: {
    ja: '関連レコードの項目を参照するには「{name}」ではなく「{expected}」を使用してください。',
    en: 'Use {expected} (not {name}) to reach fields of the related record.',
  },
  FORMULA_RELATIONSHIP_TOO_DEEP: {
    ja: '「{name}」: リレーションは {max} 階層までしか参照できません（他の数式項目を経由する場合も含みます）。',
    en: '{name}: a formula can span at most {max} relationship levels (other formula fields included).',
  },
  FORMULA_FIELD_NOT_ALLOWED: {
    ja: '項目「{name}」（{type}）は数式で使用できません。',
    en: 'Field {name} ({type}) cannot be used in formulas.',
  },
  FORMULA_PICKLIST_NOT_ALLOWED: {
    ja: '選択リスト項目「{name}」は ISPICKVAL、TEXT、ISBLANK の中でのみ使用できます。',
    en: 'Picklist field {name} can only be used in ISPICKVAL, TEXT or ISBLANK.',
  },
  FORMULA_ARG_COUNT: {
    ja: '関数 {name} には {expected}の引数が必要ですが、{actual} 個指定されています。',
    en: '{name} expects {expected} but got {actual}.',
  },
  FORMULA_ARG_TYPE: {
    ja: '関数 {name} の {index} 番目の引数には{expected}を指定してください（指定された型: {actual}）。',
    en: 'Argument {index} of {name} must be {expected} (got {actual}).',
  },
  FORMULA_OPERAND_TYPE: {
    ja: '演算子 {operator} は{left}と{right}には使用できません。',
    en: 'Operator {operator} cannot be used with {left} and {right}.',
  },
  FORMULA_UNARY_OPERAND_TYPE: {
    ja: '演算子 {operator} は{operand}には使用できません。',
    en: 'Operator {operator} cannot be used with {operand}.',
  },
  FORMULA_RETURN_TYPE_MISMATCH: {
    ja: '数式の結果は{actual}ですが、戻り値のデータ型は{expected}です。',
    en: 'The formula returns {actual}, but the return type is {expected}.',
  },
  FORMULA_CIRCULAR_REFERENCE: {
    ja: '項目「{name}」を通して循環参照になっています（{path}）。',
    en: 'Circular reference through field {name} ({path}).',
  },
  FORMULA_DIVIDE_BY_ZERO: { ja: '0 で除算しています。', en: 'Division by zero.' },
  FORMULA_INVALID_NUMBER_TEXT: {
    ja: '「{value}」は数値に変換できません。',
    en: '"{value}" cannot be converted to a number.',
  },
  FORMULA_DATE_OUT_OF_RANGE: {
    ja: '日付が範囲外です。',
    en: 'The date is out of range.',
  },
};

/** Codes whose message has no position prefix (they concern the whole formula). */
const WHOLE_FORMULA: ReadonlySet<FormulaErrorCode> = new Set([
  'FORMULA_EMPTY',
  'FORMULA_RETURN_TYPE_MISMATCH',
]);

function fill(template: string, lang: keyof LocalizedText, params: FormulaErrorParams): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    if (value === undefined) return match;
    return typeof value === 'object' ? value[lang] : String(value);
  });
}

/** The message of an error in both languages, e.g. "3文字目: …" / "Character 3: …". */
export function formulaErrorMessage(
  code: FormulaErrorCode,
  position: number,
  params: FormulaErrorParams = {},
): LocalizedText {
  const template = MESSAGES[code];
  const ja = fill(template.ja, 'ja', params);
  const en = fill(template.en, 'en', params);
  if (WHOLE_FORMULA.has(code)) return { ja, en };
  return { ja: `${position + 1}文字目: ${ja}`, en: `Character ${position + 1}: ${en}` };
}

export function formulaError(
  code: FormulaErrorCode,
  position: number,
  length: number,
  params: FormulaErrorParams = {},
): FormulaError {
  return { code, position, length, params, message: formulaErrorMessage(code, position, params) };
}

/** Thrown inside the engine and turned into a result at the public functions. */
export class FormulaFailure extends Error {
  constructor(readonly error: FormulaError) {
    super(error.message.en);
    this.name = 'FormulaFailure';
  }
}

export function fail(
  code: FormulaErrorCode,
  position: number,
  length: number,
  params: FormulaErrorParams = {},
): never {
  throw new FormulaFailure(formulaError(code, position, length, params));
}
