import type { ObjectPermissionRow } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import { changedPermissionRows } from '../lib/object-permissions';

const row = (objectId: string, flags: Partial<ObjectPermissionRow> = {}): ObjectPermissionRow => ({
  objectId,
  apiName: objectId,
  labelJa: objectId,
  labelEn: objectId,
  pluralJa: objectId,
  pluralEn: objectId,
  isCustom: false,
  read: true,
  create: true,
  edit: true,
  delete: false,
  ...flags,
});

describe('changedPermissionRows', () => {
  it('sends only the rows that differ from the saved ones', () => {
    const saved = [row('lead'), row('deal'), row('custom')];
    const rows = [
      row('lead', { read: false, create: false, edit: false }),
      row('deal'),
      row('custom'),
    ];
    expect(changedPermissionRows(saved, rows)).toEqual({
      permissions: [{ objectId: 'lead', read: false, create: false, edit: false, delete: false }],
    });
  });

  it('a row changed back to its saved value is not sent', () => {
    const saved = [row('lead')];
    expect(changedPermissionRows(saved, [row('lead')])).toEqual({ permissions: [] });
  });

  it('every flag counts, and rows missing from the saved list are sent', () => {
    const saved = [row('a'), row('b'), row('c')];
    const rows = [row('a', { delete: true }), row('b', { create: false }), row('c'), row('new')];
    expect(changedPermissionRows(saved, rows).permissions.map((p) => p.objectId)).toEqual([
      'a',
      'b',
      'new',
    ]);
  });
});
