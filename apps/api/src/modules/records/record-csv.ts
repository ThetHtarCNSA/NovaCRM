import {
  type FieldTypeKey,
  type FormulaReturnType,
  isNumericReturnType,
  type RecordDetail,
} from '@novacrm/shared';
import type { CsvCell, CsvCellKind } from '../../common/csv';
import type { RecordField } from './record-fields';

/* Record values as CSV cells: list view and report exports. */

const NUMERIC_TYPES: readonly FieldTypeKey[] = ['number', 'currency', 'percent'];

/** Numbers as plain decimals (Excel can calculate with them), other values as shown. */
export function cellOf(field: RecordField, record: Pick<RecordDetail, 'fields'>): CsvCell {
  const cell = record.fields[field.apiName];
  if (!cell) return { kind: 'text', value: null };
  const kind = kindOf(field);
  if (kind === 'number' && typeof cell.value === 'string') return { kind, value: cell.value };
  return { kind: kind === 'phone' ? kind : 'text', value: cell.display };
}

/** Roll-ups and formulas are numbers when their result is: the system computes them. */
function kindOf(field: RecordField): CsvCellKind {
  if (field.type === 'phone') return 'phone';
  if (NUMERIC_TYPES.includes(field.type)) return 'number';
  if (field.type === 'roll_up_summary') {
    return NUMERIC_TYPES.includes(field.rollUpResultType as FieldTypeKey) ? 'number' : 'text';
  }
  const returnType = field.config.return_type as FormulaReturnType;
  return field.type === 'formula' && isNumericReturnType(returnType) ? 'number' : 'text';
}

export const safeFileName = (name: string) =>
  name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').slice(0, 120);
