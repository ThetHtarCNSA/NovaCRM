import type { FieldSummary, ObjectDetail, UpdateLayoutRequest } from '@novacrm/shared';

/*
 * Page layout editor (Object Manager > Page Layout): one row per field, in
 * layout order, with a "shown" flag. Kept free of React for unit tests.
 */

export interface LayoutRow {
  field: FieldSummary;
  shown: boolean;
}

/**
 * Fields that must stay on the layout: the record name and required fields
 * (the API refuses a layout without them).
 */
export function isLockedInLayout(field: FieldSummary): boolean {
  return field.isNameField || field.required;
}

/** Rows of the editor: fields on the layout in layout order, then the others by field order. */
export function layoutRowsFrom(object: Pick<ObjectDetail, 'fields' | 'layout'>): LayoutRow[] {
  const order = new Map(
    (object.layout?.items ?? []).map((item) => [item.fieldId, item.sortOrder] as const),
  );
  const byFieldOrder = (a: FieldSummary, b: FieldSummary) =>
    a.sortOrder - b.sortOrder || a.apiName.localeCompare(b.apiName);
  const shown = object.fields
    .filter((f) => order.has(f.id))
    .sort((a, b) => order.get(a.id)! - order.get(b.id)! || byFieldOrder(a, b));
  const hidden = object.fields.filter((f) => !order.has(f.id)).sort(byFieldOrder);
  return [
    ...shown.map((field) => ({ field, shown: true })),
    ...hidden.map((field) => ({ field, shown: isLockedInLayout(field) })),
  ];
}

/** Moves the row at `index` up (-1) or down (+1); unchanged at the ends. */
export function moveLayoutRow(
  rows: readonly LayoutRow[],
  index: number,
  delta: -1 | 1,
): LayoutRow[] {
  const target = index + delta;
  if (index < 0 || index >= rows.length || target < 0 || target >= rows.length) {
    return rows.slice();
  }
  const next = rows.slice();
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

/** Shows or hides a field; locked fields always stay shown. */
export function toggleLayoutRow(rows: readonly LayoutRow[], fieldId: string): LayoutRow[] {
  return rows.map((row) =>
    row.field.id === fieldId && !isLockedInLayout(row.field) ? { ...row, shown: !row.shown } : row,
  );
}

/** Body of PUT /metadata/objects/:apiName/layout: the shown fields in order. */
export function layoutBody(rows: readonly LayoutRow[]): UpdateLayoutRequest {
  return { fields: rows.filter((r) => r.shown).map((r) => r.field.apiName) };
}

/** True when saving would change the layout (order or shown fields). */
export function isLayoutChanged(saved: readonly LayoutRow[], edited: readonly LayoutRow[]) {
  return JSON.stringify(layoutBody(saved)) !== JSON.stringify(layoutBody(edited));
}
