import { Injectable } from '@nestjs/common';
import {
  defaultFieldPermissionFor,
  FULL_OBJECT_ACCESS,
  isComputedField,
  NO_OBJECT_ACCESS,
  type ObjectAction,
  type ObjectPermissionFlags,
} from '@novacrm/shared';
import { sql, type Transaction } from 'kysely';
import { AppError } from '../../common/app-error';
import type { AuthContext } from '../../common/http';
import type { Database } from '../../database/database';
import type { RequestContext } from '../../database/request-context';
import { TenantDbService } from '../../database/tenant-db.service';

/** Field-level security of one field for the caller. */
export interface FieldAccess {
  visible: boolean;
  readOnly: boolean;
}

/** Which object to check: its api_name (e.g. "Account") or its id. */
export type ObjectRef = { apiName: string } | { id: string };

/** Who is asking and in which tenant transaction (default: the current request). */
export type PermissionContext = Pick<RequestContext, 'trx'> & {
  auth: Pick<AuthContext, 'profileId' | 'isAdmin'>;
};

/**
 * The one place that answers "may this user do X on object Y?".
 * Every records / metadata feature must call it in the API (never only in the UI).
 *
 * - Admin profiles have full access to every object (like Salesforce's
 *   "Modify All Data"), so their rows are never consulted.
 * - Other profiles: the profile's object_permissions row; no row = no access.
 * - Field-level security (`fieldAccess`): the profile's field_permissions
 *   rows, for admin profiles too (like Salesforce, "Modify All Data" does not
 *   bypass FLS); a field without a row gets defaultFieldPermissionFor().
 *   Setup screens (Object Manager) always list every field: FLS only applies
 *   to record data.
 */
@Injectable()
export class PermissionService {
  constructor(private readonly tenantDb: TenantDbService) {}

  /** The caller's four object permissions on one object. */
  async objectAccess(object: ObjectRef, ctx?: PermissionContext): Promise<ObjectPermissionFlags> {
    const { trx, auth } = ctx ?? this.current();
    if (auth.isAdmin) return { ...FULL_OBJECT_ACCESS };
    const row = await this.findRow(trx, auth.profileId, object);
    return row ?? { ...NO_OBJECT_ACCESS };
  }

  async can(action: ObjectAction, object: ObjectRef, ctx?: PermissionContext): Promise<boolean> {
    return (await this.objectAccess(object, ctx))[action];
  }

  /** The ids among `objectIds` the caller may read (one query, for navigation tabs). */
  async readableObjectIds(
    objectIds: readonly string[],
    ctx?: PermissionContext,
  ): Promise<Set<string>> {
    const { trx, auth } = ctx ?? this.current();
    if (objectIds.length === 0) return new Set();
    if (auth.isAdmin) return new Set(objectIds);
    const rows = await trx
      .selectFrom('object_permissions')
      .select('object_id')
      .where('profile_id', '=', auth.profileId)
      .where('can_read', '=', true)
      .where('object_id', 'in', objectIds)
      .execute();
    return new Set(rows.map((r) => r.object_id));
  }

  /**
   * Master-detail rule (Salesforce): access to detail records follows their
   * master. For each master-detail field of the object, the caller needs on
   * the master object:
   * - to read details: read;
   * - to create / edit / delete details: read when the field's sharing is
   *   `read_only`, edit when it is `read_write`.
   * Applied up the chain (a master that is itself a detail). A master In
   * Development counts as unreadable for non-admins. Admins: always true.
   * This is on top of the detail object's own permission (see `can`).
   */
  async masterAccess(
    action: ObjectAction,
    objectId: string,
    ctx?: PermissionContext,
    seen: Set<string> = new Set(),
  ): Promise<boolean> {
    const context = ctx ?? this.current();
    if (context.auth.isAdmin) return true;
    // Cycle guard (the field API already refuses master-detail cycles).
    const key = `${objectId}:${action}`;
    if (seen.has(key)) return true;
    seen.add(key);
    const masters = await context.trx
      .selectFrom('field_definitions as f')
      .innerJoin('object_definitions as o', (join) =>
        join
          .onRef('o.tenant_id', '=', 'f.tenant_id')
          .on('o.id', '=', sql<string>`(f.config ->> 'related_object_id')::uuid`),
      )
      .select([
        'o.id',
        'o.deployment_status',
        sql<string | null>`f.config ->> 'sharing'`.as('sharing'),
      ])
      .where('f.object_id', '=', objectId)
      .where('f.type', '=', 'master_detail')
      .execute();
    for (const master of masters) {
      if (master.deployment_status === 'in_development') return false;
      const needed: ObjectAction =
        action === 'read' || master.sharing === 'read_only' ? 'read' : 'edit';
      if (!(await this.can(needed, { id: master.id }, context))) return false;
      if (!(await this.masterAccess(needed, master.id, context, seen))) return false;
    }
    return true;
  }

  /** Throws 403 PERMISSION_DENIED unless the caller may do `action` on the object. */
  async assert(action: ObjectAction, object: ObjectRef, ctx?: PermissionContext): Promise<void> {
    if (!(await this.can(action, object, ctx))) throw new AppError(403, 'PERMISSION_DENIED');
  }

  /**
   * The caller's field-level security on every field of an object, by field id.
   * Computed types (auto number, formula, roll-up) and audit system fields are always read-only; the
   * record-name field is always visible (like Salesforce).
   */
  async fieldAccess(objectId: string, ctx?: PermissionContext): Promise<Map<string, FieldAccess>> {
    const { trx, auth } = ctx ?? this.current();
    const profile = await trx
      .selectFrom('profiles')
      .select(['api_name', 'is_admin'])
      .where('id', '=', auth.profileId)
      .executeTakeFirst();
    const rows = await trx
      .selectFrom('field_definitions as f')
      .leftJoin('field_permissions as fp', (join) =>
        join
          .onRef('fp.tenant_id', '=', 'f.tenant_id')
          .onRef('fp.field_id', '=', 'f.id')
          .on('fp.profile_id', '=', auth.profileId),
      )
      .select([
        'f.id',
        'f.type',
        'f.is_name_field',
        'f.system_column',
        'fp.visible',
        'fp.read_only',
      ])
      .where('f.object_id', '=', objectId)
      .execute();
    const access = new Map<string, FieldAccess>();
    for (const row of rows) {
      let flags: FieldAccess;
      if (row.visible !== null && row.read_only !== null) {
        flags = { visible: row.visible || row.read_only, readOnly: row.read_only };
      } else if (profile) {
        flags = defaultFieldPermissionFor(
          { apiName: profile.api_name, isAdmin: profile.is_admin },
          row.type,
          row.system_column,
        );
      } else {
        flags = { visible: false, readOnly: true };
      }
      if (row.is_name_field) flags = { ...flags, visible: true };
      if (isComputedField(row.type, row.system_column)) flags = { ...flags, readOnly: true };
      access.set(row.id, flags);
    }
    return access;
  }

  /**
   * Whether the caller's profile may read Text (Encrypted) values in clear
   * (profiles.view_encrypted_data; System Administrator by default). Others
   * get masked values only.
   * TODO(Roles & Permissions UI): add a "View Encrypted Data" checkbox to the
   * ロールと権限 screen and the profiles API so admins can change it.
   */
  async canViewEncryptedData(ctx?: PermissionContext): Promise<boolean> {
    const { trx, auth } = ctx ?? this.current();
    const row = await trx
      .selectFrom('profiles')
      .select('view_encrypted_data')
      .where('id', '=', auth.profileId)
      .executeTakeFirst();
    return row?.view_encrypted_data === true;
  }

  /** 「活動の編集」 (profiles.edit_activities): may create and change ToDos and events. */
  async canEditActivities(ctx?: PermissionContext): Promise<boolean> {
    const { trx, auth } = ctx ?? this.current();
    if (auth.isAdmin) return true;
    const row = await trx
      .selectFrom('profiles')
      .select('edit_activities')
      .where('id', '=', auth.profileId)
      .executeTakeFirst();
    return row?.edit_activities === true;
  }

  /** 「データのエクスポート」 (profiles.export_data): may export lists and reports as CSV. */
  async canExportData(ctx?: PermissionContext): Promise<boolean> {
    const { trx, auth } = ctx ?? this.current();
    if (auth.isAdmin) return true;
    const row = await trx
      .selectFrom('profiles')
      .select('export_data')
      .where('id', '=', auth.profileId)
      .executeTakeFirst();
    return row?.export_data === true;
  }

  /**
   * Setup (metadata) changes — objects, fields, layouts — are for admin
   * profiles only. Controllers also use AdminGuard; this check keeps the
   * services safe when they are called from elsewhere. Throws 403 AUTH_FORBIDDEN.
   */
  assertCanCustomize(ctx?: PermissionContext): void {
    const { auth } = ctx ?? this.current();
    if (!auth.isAdmin) throw new AppError(403, 'AUTH_FORBIDDEN');
  }

  private current(): PermissionContext {
    return { trx: this.tenantDb.trx(), auth: this.tenantDb.auth() };
  }

  private async findRow(
    trx: Transaction<Database>,
    profileId: string,
    object: ObjectRef,
  ): Promise<ObjectPermissionFlags | undefined> {
    let query = trx
      .selectFrom('object_permissions as op')
      .innerJoin('object_definitions as o', (join) =>
        join.onRef('o.tenant_id', '=', 'op.tenant_id').onRef('o.id', '=', 'op.object_id'),
      )
      .select([
        'op.can_read as read',
        'op.can_create as create',
        'op.can_edit as edit',
        'op.can_delete as delete',
      ])
      .where('op.profile_id', '=', profileId);
    query =
      'id' in object
        ? query.where('o.id', '=', object.id)
        : query.where('o.api_name', '=', object.apiName);
    return query.executeTakeFirst();
  }
}
