import type { ObjectPermissionRow, UpdateObjectPermissionsInput } from '@novacrm/shared';

/**
 * The PUT body of the permission matrix: only the rows that differ from the
 * saved ones (the API upserts the rows it gets and keeps the others). An
 * object deleted meanwhile in another tab is then never sent unless its row
 * was changed.
 */
export function changedPermissionRows(
  saved: readonly ObjectPermissionRow[],
  rows: readonly ObjectPermissionRow[],
): UpdateObjectPermissionsInput {
  const before = new Map(saved.map((r) => [r.objectId, r]));
  return {
    permissions: rows
      .filter((row) => {
        const old = before.get(row.objectId);
        return (
          !old ||
          old.read !== row.read ||
          old.create !== row.create ||
          old.edit !== row.edit ||
          old.delete !== row.delete
        );
      })
      .map(({ objectId, read, create, edit, delete: del }) => ({
        objectId,
        read,
        create,
        edit,
        delete: del,
      })),
  };
}
