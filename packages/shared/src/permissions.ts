import { z } from 'zod';

/** The four object-level permissions, in the order the UI shows them. */
export const OBJECT_ACTIONS = ['read', 'create', 'edit', 'delete'] as const;
export type ObjectAction = (typeof OBJECT_ACTIONS)[number];

export type ObjectPermissionFlags = Record<ObjectAction, boolean>;

export const NO_OBJECT_ACCESS: Readonly<ObjectPermissionFlags> = Object.freeze({
  read: false,
  create: false,
  edit: false,
  delete: false,
});

export const FULL_OBJECT_ACCESS: Readonly<ObjectPermissionFlags> = Object.freeze({
  read: true,
  create: true,
  edit: true,
  delete: true,
});

/*
 * Dependency rules (same as Salesforce, and enforced by DB check constraints):
 *   Create, Edit and Delete need Read;  Delete needs Edit.
 */

/**
 * Makes a full set of flags consistent by GRANTING what is missing
 * (Create/Edit/Delete ✔ → Read ✔; Delete ✔ → Edit ✔).
 * Used by the API on every saved row, so stored rows are always valid.
 */
export function normalizeObjectPermission(flags: ObjectPermissionFlags): ObjectPermissionFlags {
  const edit = flags.edit || flags.delete;
  return {
    read: flags.read || flags.create || edit,
    create: flags.create,
    edit,
    delete: flags.delete,
  };
}

/**
 * Sets one permission (a click in the permission matrix) and fixes the
 * others so the row stays valid:
 * - turning ON  Create/Edit/Delete also turns on Read; Delete also turns on Edit;
 * - turning OFF Read turns off Create, Edit and Delete; Edit turns off Delete.
 */
export function setObjectPermission(
  flags: ObjectPermissionFlags,
  action: ObjectAction,
  value: boolean,
): ObjectPermissionFlags {
  const next = { ...flags, [action]: value };
  if (value) return normalizeObjectPermission(next);
  if (action === 'read') return { ...NO_OBJECT_ACCESS };
  if (action === 'edit') next.delete = false;
  return next;
}

/** One row of a profile's permission matrix (GET /profiles/:id/object-permissions). */
export interface ObjectPermissionRow extends ObjectPermissionFlags {
  objectId: string;
  apiName: string;
  labelJa: string;
  labelEn: string;
  pluralJa: string;
  pluralEn: string;
  isCustom: boolean;
}

export interface ProfileSummary {
  id: string;
  apiName: string;
  labelJa: string;
  labelEn: string;
  description: string | null;
  isAdmin: boolean;
  isSystem: boolean;
  /** 「活動の編集」: may create, change and delete ToDos and events. Always true for admins. */
  editActivities: boolean;
  /** 「データのエクスポート」: may export lists (and reports) as CSV. Always true for admins. */
  exportData: boolean;
}

/** Response of GET/PUT /profiles/:id/object-permissions. */
export interface ProfileObjectPermissions {
  profile: ProfileSummary;
  /** false for admin profiles: they always have full access. */
  editable: boolean;
  permissions: ObjectPermissionRow[];
}

/** Most rows accepted in one PUT (one per object). */
export const MAX_PERMISSION_ROWS = 1000;

/** Body of PUT /profiles/:id/object-permissions. Rows are normalized on save. */
export const updateObjectPermissionsSchema = z.strictObject({
  permissions: z
    .array(
      z.strictObject({
        objectId: z.uuid(),
        read: z.boolean(),
        create: z.boolean(),
        edit: z.boolean(),
        delete: z.boolean(),
      }),
    )
    .max(MAX_PERMISSION_ROWS),
  /** 「活動の編集」 of the profile; left out = unchanged. */
  editActivities: z.boolean().optional(),
  /** 「データのエクスポート」 of the profile; left out = unchanged. */
  exportData: z.boolean().optional(),
});

export type UpdateObjectPermissionsInput = z.output<typeof updateObjectPermissionsSchema>;
