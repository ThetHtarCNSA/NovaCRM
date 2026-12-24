import {
  FIELD_TYPES,
  type FieldTypeKey,
  type FORMULA_RETURN_TYPES,
  type LocalizedText,
} from '../field-types';

/** Value types inside a formula. `null` is the type of the NULL literal (fits anywhere). */
export type FormulaType =
  'number' | 'text' | 'boolean' | 'date' | 'datetime' | 'time' | 'picklist' | 'null';

export type FormulaReturnType = (typeof FORMULA_RETURN_TYPES)[number];

export type BlankHandling = 'zero' | 'blank';

/**
 * What the formula engine needs to know about a field of the object.
 * Formula fields also give their own formula settings, so other formulas can
 * use them (type of the value, cycle check, evaluation).
 */
export interface FormulaFieldMeta {
  apiName: string;
  type: FieldTypeKey;
  /** Formula fields only. */
  formula?: string;
  returnType?: FormulaReturnType;
  blankHandling?: BlankHandling;
  /** Number / currency / percent fields and numeric formulas. */
  decimalPlaces?: number | null;
  /** Lookup / master-detail: API name of the related (parent) object. */
  relatedObject?: string;
  /** field_definitions.id, when the caller knows it (the API: FIELD_IN_USE checks). */
  id?: string;
}

/**
 * Field metadata of other objects, for cross-object references such as
 * `Account__r.Owner__r.Name`. The API loads the objects a formula can reach
 * before checking or evaluating it.
 */
export interface FormulaSchema {
  /** Fields of the object (API name, matched ignoring case); undefined when unknown. */
  fieldsOf(objectApiName: string): readonly FormulaFieldMeta[] | undefined;
}

/** Relationship levels a formula can span, through other formula fields included (Salesforce: 10). */
export const FORMULA_MAX_RELATIONSHIP_DEPTH = 5;

/**
 * The name used in formulas to step into the parent record of a lookup /
 * master-detail field: custom `Account__c` → `Account__r`; a standard field
 * loses a final `Id` (`OwnerId` → `Owner`, `CreatedById` → `CreatedBy`, like
 * Salesforce) or keeps its API name (Contact's `Account`). Null for other types.
 */
export function relationshipNameOf(
  field: Pick<FormulaFieldMeta, 'apiName' | 'type'>,
): string | null {
  if (field.type !== 'lookup' && field.type !== 'master_detail') return null;
  const name = field.apiName;
  if (name.slice(-3).toLowerCase() === '__c') return `${name.slice(0, -3)}__r`;
  return name.length > 2 && name.endsWith('Id') ? name.slice(0, -2) : name;
}

/** Splits a field reference into its parts: `Account__r.Name` → ['Account__r', 'Name']. */
export function referencePath(reference: string): string[] {
  return reference.split('.');
}

/** Whether a field reference crosses a relationship (`Account__r.Name`). */
export function isCrossObjectReference(reference: string): boolean {
  return reference.includes('.');
}

/** Field types a formula cannot use (Salesforce does not allow them either). */
export const FORMULA_UNSUPPORTED_FIELD_TYPES: readonly FieldTypeKey[] = [
  'multi_picklist',
  'geolocation',
  'encrypted_text',
  'long_text_area',
  'rich_text_area',
  'external_lookup',
];

const FIELD_TYPE_TO_FORMULA: Partial<Record<FieldTypeKey, FormulaType>> = {
  auto_number: 'text',
  roll_up_summary: 'number',
  lookup: 'text',
  master_detail: 'text',
  checkbox: 'boolean',
  currency: 'number',
  date: 'date',
  datetime: 'datetime',
  email: 'text',
  number: 'number',
  percent: 'number',
  phone: 'text',
  picklist: 'picklist',
  text: 'text',
  text_area: 'text',
  time: 'time',
  url: 'text',
};

const RETURN_TYPE_TO_FORMULA: Record<FormulaReturnType, FormulaType> = {
  checkbox: 'boolean',
  currency: 'number',
  number: 'number',
  percent: 'number',
  date: 'date',
  datetime: 'datetime',
  text: 'text',
  time: 'time',
};

export function formulaTypeOfReturnType(returnType: FormulaReturnType): FormulaType {
  return RETURN_TYPE_TO_FORMULA[returnType];
}

/** The type a field has inside formulas, or null when formulas cannot use it. */
export function formulaTypeOfField(field: FormulaFieldMeta): FormulaType | null {
  if (field.type === 'formula') {
    return field.returnType ? formulaTypeOfReturnType(field.returnType) : null;
  }
  return FIELD_TYPE_TO_FORMULA[field.type] ?? null;
}

export function isNumericReturnType(returnType: FormulaReturnType): boolean {
  return returnType === 'number' || returnType === 'currency' || returnType === 'percent';
}

/**
 * Decimal places of a numeric formula result: the field's setting, otherwise
 * 0 for currency (JPY) and 2 for number / percent (Salesforce default).
 */
export function formulaDecimalPlaces(
  returnType: FormulaReturnType,
  decimalPlaces: number | null | undefined,
): number {
  if (decimalPlaces !== null && decimalPlaces !== undefined) return decimalPlaces;
  return returnType === 'currency' ? 0 : 2;
}

const TYPE_LABELS: Record<FormulaType, LocalizedText> = {
  number: { ja: '数値', en: 'Number' },
  text: { ja: 'テキスト', en: 'Text' },
  boolean: { ja: 'チェックボックス（TRUE/FALSE）', en: 'Checkbox (TRUE/FALSE)' },
  date: { ja: '日付', en: 'Date' },
  datetime: { ja: '日付/時間', en: 'Date/Time' },
  time: { ja: '時間', en: 'Time' },
  picklist: { ja: '選択リスト', en: 'Picklist' },
  null: { ja: 'NULL', en: 'NULL' },
};

export function formulaTypeLabel(type: FormulaType): LocalizedText {
  return TYPE_LABELS[type];
}

/** "数値または日付" / "Number or Date". */
export function formulaTypeListLabel(types: readonly FormulaType[]): LocalizedText {
  const labels = types.map((t) => TYPE_LABELS[t]);
  return {
    ja: labels.map((l) => l.ja).join('または'),
    en: labels.map((l) => l.en).join(' or '),
  };
}

export function fieldTypeLabel(type: FieldTypeKey): LocalizedText {
  return FIELD_TYPES[type].label;
}
