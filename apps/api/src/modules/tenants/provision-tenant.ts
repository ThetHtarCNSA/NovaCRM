import { FULL_OBJECT_ACCESS, NO_OBJECT_ACCESS, type ObjectPermissionFlags } from '@novacrm/shared';
import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../../database/database';

/**
 * Everything a new tenant needs before its first user can work:
 * the standard profiles, the standard objects and the default object
 * permissions of every profile on every object.
 *
 * Used by `db:seed` today and by tenant sign-up later.
 */

/** Profiles every tenant has (is_system = true: they cannot be deleted). */
export const STANDARD_PROFILES = [
  {
    api_name: 'system_administrator',
    label_ja: 'システム管理者',
    label_en: 'System Administrator',
    is_admin: true,
  },
  {
    api_name: 'standard_user',
    label_ja: '標準ユーザー',
    label_en: 'Standard User',
    is_admin: false,
  },
  { api_name: 'read_only', label_ja: '参照のみ', label_en: 'Read Only', is_admin: false },
] as const;

/** Standard objects (CLAUDE.md §8). Milestone 3 adds their fields. */
export const STANDARD_OBJECTS = [
  {
    api_name: 'Account',
    label_ja: '取引先',
    label_en: 'Account',
    plural_ja: '取引先',
    plural_en: 'Accounts',
  },
  {
    api_name: 'Contact',
    label_ja: '取引先責任者',
    label_en: 'Contact',
    plural_ja: '取引先責任者',
    plural_en: 'Contacts',
  },
  {
    api_name: 'Lead',
    label_ja: 'リード',
    label_en: 'Lead',
    plural_ja: 'リード',
    plural_en: 'Leads',
  },
  {
    api_name: 'Opportunity',
    label_ja: '商談',
    label_en: 'Opportunity',
    plural_ja: '商談',
    plural_en: 'Opportunities',
  },
] as const;

/**
 * The permission a profile gets on an object it has no row for yet
 * (a new tenant, and in Milestone 3 every new custom object):
 * admin profiles: all · Standard User: read/create/edit · Read Only: read ·
 * any other (admin-made) profile: none.
 */
export function defaultObjectPermission(profile: {
  api_name: string;
  is_admin: boolean;
}): ObjectPermissionFlags {
  if (profile.is_admin) return { ...FULL_OBJECT_ACCESS };
  switch (profile.api_name) {
    case 'standard_user':
      return { read: true, create: true, edit: true, delete: false };
    case 'read_only':
      return { read: true, create: false, edit: false, delete: false };
    default:
      return { ...NO_OBJECT_ACCESS };
  }
}

/**
 * Inserts the default permission row of every profile of the tenant for the
 * given objects. Existing rows are kept (an admin may have changed them).
 */
export async function grantDefaultObjectPermissions(
  trx: Transaction<Database> | Kysely<Database>,
  tenantId: string,
  objectIds: readonly string[],
): Promise<void> {
  if (objectIds.length === 0) return;
  const profiles = await trx
    .selectFrom('profiles')
    .select(['id', 'api_name', 'is_admin'])
    .where('tenant_id', '=', tenantId)
    .execute();
  const rows = profiles.flatMap((profile) => {
    const p = defaultObjectPermission(profile);
    return objectIds.map((objectId) => ({
      tenant_id: tenantId,
      profile_id: profile.id,
      object_id: objectId,
      can_read: p.read,
      can_create: p.create,
      can_edit: p.edit,
      can_delete: p.delete,
    }));
  });
  if (rows.length === 0) return;
  await trx
    .insertInto('object_permissions')
    .values(rows)
    .onConflict((oc) => oc.columns(['tenant_id', 'profile_id', 'object_id']).doNothing())
    .execute();
}

export interface ProvisionedTenant {
  /** profile api_name → id */
  profileIds: Map<string, string>;
  /** object api_name → id */
  objectIds: Map<string, string>;
}

/**
 * Creates (or updates the labels of) the standard profiles and objects and
 * adds missing default permissions. Idempotent: safe to run again.
 * `trx` must run with app.tenant_id = tenantId (see withTenant) when it is
 * the RLS-restricted app role.
 */
export async function provisionTenant(
  trx: Transaction<Database>,
  tenantId: string,
): Promise<ProvisionedTenant> {
  const profileIds = new Map<string, string>();
  for (const p of STANDARD_PROFILES) {
    const row = await trx
      .insertInto('profiles')
      .values({ tenant_id: tenantId, is_system: true, ...p })
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'api_name']).doUpdateSet({
          label_ja: p.label_ja,
          label_en: p.label_en,
          is_admin: p.is_admin,
          is_system: true,
        }),
      )
      .returning('id')
      .executeTakeFirstOrThrow();
    profileIds.set(p.api_name, row.id);
  }

  const objectIds = new Map<string, string>();
  for (const o of STANDARD_OBJECTS) {
    const row = await trx
      .insertInto('object_definitions')
      .values({ tenant_id: tenantId, is_custom: false, ...o })
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'api_name']).doUpdateSet({
          label_ja: o.label_ja,
          label_en: o.label_en,
          plural_ja: o.plural_ja,
          plural_en: o.plural_en,
        }),
      )
      .returning('id')
      .executeTakeFirstOrThrow();
    objectIds.set(o.api_name, row.id);
  }

  await grantDefaultObjectPermissions(trx, tenantId, [...objectIds.values()]);
  return { profileIds, objectIds };
}
