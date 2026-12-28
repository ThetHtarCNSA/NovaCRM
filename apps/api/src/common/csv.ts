/*
 * CSV files for Excel: UTF-8 with a BOM (else Excel reads Japanese as
 * Shift_JIS), CRLF lines, and no formula injection: a text that starts with
 * = + - @, Tab or CR would run as a formula, so it gets a leading '.
 * Also for report exports (6-F).
 */

export const CSV_BOM = '\uFEFF';
export const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';

/**
 * - number: number, currency and percent values (plain decimals);
 * - phone: values of Phone fields, which often start with +;
 * - text: everything else.
 * A number or phone that does not look like one is treated as text.
 */
export type CsvCellKind = 'text' | 'number' | 'phone';

export interface CsvCell {
  kind: CsvCellKind;
  value: string | null;
}

const FORMULA_START = /^[=+\-@\t\r]/;
const PHONE = /^[+0-9\-\s()]+$/;
const DECIMAL = /^-?\d+(\.\d+)?$/;

function isSafe({ kind, value }: CsvCell): boolean {
  if (value === null || !FORMULA_START.test(value)) return true;
  if (kind === 'number') return DECIMAL.test(value);
  // No Tab or CR at the start, although \s allows them inside.
  if (kind === 'phone') return PHONE.test(value) && !/^[\t\r]/.test(value);
  return false;
}

export function csvCell(cell: CsvCell): string {
  const value = `${isSafe(cell) ? '' : "'"}${cell.value ?? ''}`;
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export const csvLine = (cells: readonly CsvCell[]): string => `${cells.map(csvCell).join(',')}\r\n`;

/** A whole file, header first. */
export function csvFile(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const head = csvLine(header.map((value) => ({ kind: 'text', value })));
  return CSV_BOM + head + rows.map(csvLine).join('');
}
