import { Injectable } from '@nestjs/common';
import {
  FULL_OBJECT_ACCESS,
  NO_OBJECT_ACCESS,
  type ObjectAction,
  type ObjectPermissionFlags,
} from '@novacrm/shared';
import type { Transaction } from 'kysely';
import { AppError } from '../../common/app-error';
import type { AuthContext } from '../../common/http';
import type { Database } from '../../database/database';
import type { RequestContext } from '../../database/request-context';
import { TenantDbService } from '../../database/tenant-db.service';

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
 * - Field-level security (field_permissions: visible / read-only) will be
 *   added here in Milestone 3 (`fieldAccess`), next to the object checks.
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

  /** Throws 403 PERMISSION_DENIED unless the caller may do `action` on the object. */
  async assert(action: ObjectAction, object: ObjectRef, ctx?: PermissionContext): Promise<void> {
    if (!(await this.can(action, object, ctx))) throw new AppError(403, 'PERMISSION_DENIED');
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
