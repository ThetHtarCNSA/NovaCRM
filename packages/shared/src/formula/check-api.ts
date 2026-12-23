import { z } from 'zod';
import { API_NAME_PATTERN, FORMULA_RETURN_TYPES, type FieldTypeKey } from '../field-types';
import type { FormulaError } from './errors';
import type { FormulaType } from './types';

/**
 * POST /metadata/formula/check — "Check Syntax" of the New Custom Field wizard
 * and the field detail page.
 */
export const formulaCheckSchema = z.strictObject({
  objectApiName: z.string().trim().min(1).max(80),
  /**
   * API name of the formula field (with `__c`) being created or edited, so
   * references to it are reported as circular. Optional.
   */
  fieldApiName: z.string().trim().regex(API_NAME_PATTERN).optional(),
  /** Longer formulas are answered with FORMULA_TOO_COMPLEX, not a 400. */
  formula: z.string().max(100_000),
  returnType: z.enum(FORMULA_RETURN_TYPES),
});

export type FormulaCheckInput = z.output<typeof formulaCheckSchema>;

/**
 * Always 200: a formula error is the result of the check, not a bad request.
 * `references` are API names as defined on the object.
 */
export type FormulaCheckResponse =
  { ok: true; references: string[]; resultType: FormulaType } | { ok: false; error: FormulaError };

/** One field in the Insert Field picker (GET /metadata/formula/fields/:objectApiName). */
export interface FormulaPickerField {
  apiName: string;
  labelJa: string;
  labelEn: string;
  type: FieldTypeKey;
  /** Formulas can use it (its type is allowed). */
  usable: boolean;
  /** Lookup / master-detail: the name to step into the parent (`Account__r`). */
  relationshipName: string | null;
  /** Lookup / master-detail: the parent object. */
  relatedObject: { apiName: string; labelJa: string; labelEn: string } | null;
}

export interface FormulaPickerObject {
  apiName: string;
  labelJa: string;
  labelEn: string;
  fields: FormulaPickerField[];
}
