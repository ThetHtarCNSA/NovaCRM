import {
  type CheckFormulaResult,
  checkFormula,
  FORMULA_SYNTAX_ERROR_CODES,
  type FormulaError,
  type FormulaFieldMeta,
  type FormulaReturnType,
} from '@novacrm/shared';
import type { Transaction } from 'kysely';
import type { FieldError } from '../../common/app-error';
import type { Database } from '../../database/database';
import type { FieldRow, ObjectRow } from './metadata-rows';

/** What the formula engine needs to know about a field row. */
export function toFormulaFieldMeta(
  f: Pick<FieldRow, 'api_name' | 'type' | 'decimal_places' | 'config'>,
): FormulaFieldMeta {
  const meta: FormulaFieldMeta = {
    apiName: f.api_name,
    type: f.type,
    decimalPlaces: f.decimal_places,
  };
  if (f.type === 'formula') {
    meta.formula = String(f.config.formula ?? '');
    meta.returnType = f.config.return_type as FormulaReturnType;
    meta.blankHandling = f.config.blank_handling === 'blank' ? 'blank' : 'zero';
  }
  return meta;
}

/** All fields of an object as formula metadata. */
export async function formulaFieldsOf(
  trx: Transaction<Database>,
  objectId: string,
): Promise<FormulaFieldMeta[]> {
  const rows = await trx
    .selectFrom('field_definitions')
    .select(['api_name', 'type', 'decimal_places', 'config'])
    .where('object_id', '=', objectId)
    .orderBy('sort_order')
    .execute();
  return rows.map(toFormulaFieldMeta);
}

/**
 * Full check (syntax, field references, types, return type, circular
 * references) of a formula for a field of `object`.
 */
export async function checkObjectFormula(
  trx: Transaction<Database>,
  object: ObjectRow,
  input: { formula: string; returnType: FormulaReturnType; fieldApiName?: string },
): Promise<CheckFormulaResult> {
  return checkFormula(input.formula, {
    fields: await formulaFieldsOf(trx, object.id),
    returnType: input.returnType,
    selfApiName: input.fieldApiName,
  });
}

/**
 * The field error (400 VALIDATION_FAILED) for a formula error: one of
 * FIELD_FORMULA_SYNTAX / _UNKNOWN_FIELD / _CIRCULAR / _TYPE, with the
 * engine's precise message ("3文字目: …") in both languages.
 */
export function formulaFieldError(error: FormulaError, path = 'settings.formula'): FieldError {
  let code: FieldError['code'];
  if (FORMULA_SYNTAX_ERROR_CODES.includes(error.code)) code = 'FIELD_FORMULA_SYNTAX';
  else if (error.code === 'FORMULA_UNKNOWN_FIELD') code = 'FIELD_FORMULA_UNKNOWN_FIELD';
  else if (error.code === 'FORMULA_CIRCULAR_REFERENCE') code = 'FIELD_FORMULA_CIRCULAR';
  else code = 'FIELD_FORMULA_TYPE';
  return { path, code, params: { position: error.position + 1 }, message: error.message };
}
