import {
  defaultFieldPermissionFor,
  FIELD_TYPES,
  type FieldTypeKey,
  FULL_OBJECT_ACCESS,
  NO_OBJECT_ACCESS,
  type ObjectPermissionFlags,
  parseFieldConfig,
  splitFieldSettings,
  SYSTEM_FIELDS,
  type SystemColumn,
  USER_OBJECT,
} from '@novacrm/shared';
import { type Kysely, sql, type Transaction } from 'kysely';
import type { Database } from '../../database/database';
import { STANDARD_FIELDS, type StandardFieldSpec } from './standard-fields';

/**
 * Everything a new tenant needs before its first user can work:
 * the standard profiles, the standard objects with their standard fields,
 * a default page layout per object, and the default object and field
 * permissions of every profile.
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

/** Standard objects (CLAUDE.md §8). Their fields are in standard-fields.ts. */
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

/** Settings of every standard object: live, searchable, reportable. */
const STANDARD_OBJECT_SETTINGS = {
  deployment_status: 'deployed',
  allow_reports: true,
  allow_activities: true,
  track_field_history: true,
  allow_search: true,
  notes_and_attachments: true,
  has_tab: true,
} as const;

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
  /** object api_name → (field api_name → id) */
  fieldIds: Map<string, Map<string, string>>;
}

/**
 * Creates (or updates the labels of) the standard profiles and objects, adds
 * missing standard fields, default layouts and default object/field
 * permissions. Idempotent: safe to run again, keeps admin changes.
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
      .values({
        tenant_id: tenantId,
        is_system: true,
        view_encrypted_data: p.is_admin,
        // 「活動の編集」: an admin may change it later (not updated below).
        edit_activities: p.is_admin || p.api_name === 'standard_user',
        export_data: p.is_admin || p.api_name === 'standard_user',
        ...p,
      })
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
    const nameField = STANDARD_FIELDS[o.api_name]?.find((f) => f.is_name_field);
    const row = await trx
      .insertInto('object_definitions')
      .values({
        tenant_id: tenantId,
        is_custom: false,
        ...o,
        ...STANDARD_OBJECT_SETTINGS,
        record_name_label_ja: nameField?.label_ja ?? '名前',
        record_name_label_en: nameField?.label_en ?? 'Name',
      })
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

  const fieldIds = new Map<string, Map<string, string>>();
  const systemFieldIds: string[] = [];
  for (const o of STANDARD_OBJECTS) {
    const objectId = objectIds.get(o.api_name)!;
    const fields = await provisionStandardFields(trx, tenantId, objectId, o.api_name, objectIds);
    fieldIds.set(o.api_name, fields);
    systemFieldIds.push(...(await provisionSystemFields(trx, tenantId, objectId)));
    await ensureDefaultLayout(trx, tenantId, objectId, {
      api_name: `${o.api_name}_Layout`,
      label_ja: `${o.label_ja}レイアウト`,
      label_en: `${o.label_en} Layout`,
    });
  }
  await grantDefaultFieldPermissions(trx, tenantId, [
    ...[...fieldIds.values()].flatMap((m) => [...m.values()]),
    ...systemFieldIds,
  ]);
  // Only those that do not exist yet (migration 0018).
  await sql`select provision_sample_reports(${tenantId}::uuid)`.execute(trx);
  // The default dashboard uses them (migration 0019).
  await sql`select provision_sample_dashboard(${tenantId}::uuid)`.execute(trx);
  return { profileIds, objectIds, fieldIds };
}

/**
 * Inserts the standard fields of one object that do not exist yet (with their
 * picklist values). Existing fields are left alone: an admin may have changed
 * them. Returns field api_name → id for all standard fields of the object.
 */
async function provisionStandardFields(
  trx: Transaction<Database>,
  tenantId: string,
  objectId: string,
  objectApiName: string,
  objectIds: ReadonlyMap<string, string>,
): Promise<Map<string, string>> {
  const specs = STANDARD_FIELDS[objectApiName] ?? [];
  const existing = await trx
    .selectFrom('field_definitions')
    .select(['id', 'api_name'])
    .where('tenant_id', '=', tenantId)
    .where('object_id', '=', objectId)
    .execute();
  const ids = new Map(existing.map((f) => [f.api_name, f.id]));

  for (const [index, spec] of specs.entries()) {
    if (ids.has(spec.api_name)) continue;
    const row = await insertStandardField(trx, tenantId, objectId, spec, index, objectIds);
    ids.set(spec.api_name, row);
  }
  return new Map(specs.map((s) => [s.api_name, ids.get(s.api_name)!]));
}

/** sort_order of the first system field: always after the object's other fields. */
export const SYSTEM_FIELD_SORT_ORDER = 100_000;

/**
 * Inserts the system fields (OwnerId, CreatedById, …) the object does not
 * have yet and returns the ids of all of them. Call it for every new object,
 * before ensureDefaultLayout() and grantDefaultFieldPermissions().
 */
export async function provisionSystemFields(
  trx: Transaction<Database>,
  tenantId: string,
  objectId: string,
): Promise<string[]> {
  await trx
    .insertInto('field_definitions')
    .values(
      SYSTEM_FIELDS.map((f, i) => ({
        tenant_id: tenantId,
        object_id: objectId,
        api_name: f.apiName,
        label_ja: f.labelJa,
        label_en: f.labelEn,
        type: f.type,
        is_custom: false,
        system_column: f.column,
        sort_order: SYSTEM_FIELD_SORT_ORDER + (i + 1) * 10,
        in_layout: f.inLayout,
        config: JSON.stringify(f.type === 'lookup' ? { related_object: USER_OBJECT.apiName } : {}),
      })),
    )
    .onConflict((oc) => oc.columns(['tenant_id', 'object_id', 'api_name']).doNothing())
    .execute();
  const rows = await trx
    .selectFrom('field_definitions')
    .select('id')
    .where('tenant_id', '=', tenantId)
    .where('object_id', '=', objectId)
    .where('system_column', 'is not', null)
    .execute();
  return rows.map((r) => r.id);
}

/** Validated with the shared field-type registry, like any admin-made field. */
export function standardFieldSettings(
  spec: StandardFieldSpec,
  objectIds: ReadonlyMap<string, string>,
): Record<string, unknown> {
  let settings: Record<string, unknown> = { ...(spec.settings ?? {}) };
  if (spec.lookup_to) {
    const relatedId = objectIds.get(spec.lookup_to);
    if (!relatedId) throw new Error(`lookup target ${spec.lookup_to} is not provisioned`);
    settings = { ...settings, related_object_id: relatedId };
  }
  return parseFieldConfig(spec.type, settings) as Record<string, unknown>;
}

async function insertStandardField(
  trx: Transaction<Database>,
  tenantId: string,
  objectId: string,
  spec: StandardFieldSpec,
  index: number,
  objectIds: ReadonlyMap<string, string>,
): Promise<string> {
  const settings = standardFieldSettings(spec, objectIds);
  const { columns, config } = splitFieldSettings(settings);
  const row = await trx
    .insertInto('field_definitions')
    .values({
      tenant_id: tenantId,
      object_id: objectId,
      api_name: spec.api_name,
      label_ja: spec.label_ja,
      label_en: spec.label_en,
      type: spec.type,
      is_custom: false,
      is_name_field: spec.is_name_field ?? false,
      required: (spec.required ?? false) || FIELD_TYPES[spec.type].alwaysRequired,
      ...columns,
      config: JSON.stringify(config),
      sort_order: (index + 1) * 10,
      in_layout: true,
    })
    .returning('id')
    .executeTakeFirstOrThrow();

  if (spec.picklist?.length) {
    const firstIsDefault = settings.first_value_default === true;
    await trx
      .insertInto('picklist_values')
      .values(
        spec.picklist.map((v, i) => ({
          tenant_id: tenantId,
          field_id: row.id,
          ...v,
          sort_order: (i + 1) * 10,
          is_default: firstIsDefault && i === 0,
        })),
      )
      .execute();
  }
  return row.id;
}

/**
 * Creates the object's default page layout with every in_layout field (in
 * sort order) when it has none. An existing layout is kept as the admin left
 * it, except that the record-name field is always on it.
 */
export async function ensureDefaultLayout(
  trx: Transaction<Database>,
  tenantId: string,
  objectId: string,
  layout: { api_name: string; label_ja: string; label_en: string },
): Promise<string> {
  const fields = await trx
    .selectFrom('field_definitions')
    .select(['id', 'is_name_field', 'in_layout'])
    .where('tenant_id', '=', tenantId)
    .where('object_id', '=', objectId)
    .orderBy('sort_order')
    .orderBy('api_name')
    .execute();

  let layoutId = (
    await trx
      .selectFrom('page_layouts')
      .select('id')
      .where('tenant_id', '=', tenantId)
      .where('object_id', '=', objectId)
      .where('is_default', '=', true)
      .executeTakeFirst()
  )?.id;

  const onLayout = layoutId
    ? fields.filter((f) => f.is_name_field)
    : fields.filter((f) => f.in_layout);
  if (!layoutId) {
    layoutId = (
      await trx
        .insertInto('page_layouts')
        .values({ tenant_id: tenantId, object_id: objectId, is_default: true, ...layout })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
  }
  if (onLayout.length > 0) {
    const id = layoutId;
    await trx
      .insertInto('page_layout_items')
      .values(
        onLayout.map((f, i) => ({
          tenant_id: tenantId,
          object_id: objectId,
          layout_id: id,
          field_id: f.id,
          sort_order: (i + 1) * 10,
        })),
      )
      .onConflict((oc) => oc.columns(['layout_id', 'field_id']).doNothing())
      .execute();
  }
  return layoutId;
}

export interface FieldPermissionFlags {
  visible: boolean;
  read_only: boolean;
}

/**
 * The field-level security a profile gets on a field it has no row for yet
 * (a new tenant, and later every new custom field):
 * admin profiles and Standard User: visible + editable · Read Only: visible +
 * read-only · any other (admin-made) profile: hidden.
 * Computed types (auto number, formula, roll-up) and audit system fields are
 * read-only for everyone.
 */
export function defaultFieldPermission(
  profile: { api_name: string; is_admin: boolean },
  field: { type: FieldTypeKey; system_column?: SystemColumn | null },
): FieldPermissionFlags {
  // One rule for the API and the wizard (packages/shared).
  const flags = defaultFieldPermissionFor(
    { apiName: profile.api_name, isAdmin: profile.is_admin },
    field.type,
    field.system_column,
  );
  return { visible: flags.visible, read_only: flags.readOnly };
}

/**
 * Inserts the default field_permissions row of every profile of the tenant
 * for the given fields. Existing rows are kept (an admin may have changed them).
 */
export async function grantDefaultFieldPermissions(
  trx: Transaction<Database> | Kysely<Database>,
  tenantId: string,
  fieldIds: readonly string[],
): Promise<void> {
  if (fieldIds.length === 0) return;
  const [profiles, fields] = await Promise.all([
    trx
      .selectFrom('profiles')
      .select(['id', 'api_name', 'is_admin'])
      .where('tenant_id', '=', tenantId)
      .execute(),
    trx
      .selectFrom('field_definitions')
      .select(['id', 'type', 'system_column'])
      .where('tenant_id', '=', tenantId)
      .where('id', 'in', fieldIds)
      .execute(),
  ]);
  const rows = profiles.flatMap((profile) =>
    fields.map((f) => ({
      tenant_id: tenantId,
      profile_id: profile.id,
      field_id: f.id,
      ...defaultFieldPermission(profile, f),
    })),
  );
  if (rows.length === 0) return;
  await trx
    .insertInto('field_permissions')
    .values(rows)
    .onConflict((oc) => oc.columns(['tenant_id', 'profile_id', 'field_id']).doNothing())
    .execute();
}
