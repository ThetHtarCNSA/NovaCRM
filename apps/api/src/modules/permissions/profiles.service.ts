import { Injectable } from '@nestjs/common';
import {
  normalizeObjectPermission,
  type ProfileObjectPermissions,
  type ProfileSummary,
  type UpdateObjectPermissionsInput,
} from '@novacrm/shared';
import { sql, type Transaction } from 'kysely';
import { AppError, type FieldError } from '../../common/app-error';
import type { Database } from '../../database/database';
import { TenantDbService } from '../../database/tenant-db.service';

/** Admin profiles always have the permission, whatever the column says. */
const EDIT_ACTIVITIES = sql<boolean>`is_admin or edit_activities`.as('editActivities');
const EXPORT_DATA = sql<boolean>`is_admin or export_data`.as('exportData');

/** Profiles and their object permissions (Setup > Roles & permissions). */
@Injectable()
export class ProfilesService {
  constructor(private readonly tenantDb: TenantDbService) {}

  list(): Promise<ProfileSummary[]> {
    return (
      this.tenantDb
        .trx()
        .selectFrom('profiles')
        .select([
          'id',
          'api_name as apiName',
          'label_ja as labelJa',
          'label_en as labelEn',
          'description',
          'is_admin as isAdmin',
          'is_system as isSystem',
          EDIT_ACTIVITIES,
          EXPORT_DATA,
        ])
        // Admin profiles first, then standard (system) profiles, then by API name.
        .orderBy('is_admin', 'desc')
        .orderBy('is_system', 'desc')
        .orderBy('api_name')
        .execute()
    );
  }

  async objectPermissions(profileId: string): Promise<ProfileObjectPermissions> {
    const trx = this.tenantDb.trx();
    const profile = await this.findProfile(trx, profileId);
    const rows = await trx
      .selectFrom('object_definitions as o')
      .leftJoin('object_permissions as op', (join) =>
        join
          .onRef('op.tenant_id', '=', 'o.tenant_id')
          .onRef('op.object_id', '=', 'o.id')
          .on('op.profile_id', '=', profileId),
      )
      .select([
        'o.id as objectId',
        'o.api_name as apiName',
        'o.label_ja as labelJa',
        'o.label_en as labelEn',
        'o.plural_ja as pluralJa',
        'o.plural_en as pluralEn',
        'o.is_custom as isCustom',
        'op.can_read',
        'op.can_create',
        'op.can_edit',
        'op.can_delete',
      ])
      // Standard objects first, then custom objects, each by API name.
      .orderBy('o.is_custom')
      .orderBy('o.api_name')
      .execute();

    return {
      profile,
      editable: !profile.isAdmin,
      permissions: rows.map(({ can_read, can_create, can_edit, can_delete, ...object }) =>
        profile.isAdmin
          ? { ...object, read: true, create: true, edit: true, delete: true }
          : {
              ...object,
              read: can_read ?? false,
              create: can_create ?? false,
              edit: can_edit ?? false,
              delete: can_delete ?? false,
            },
      ),
    };
  }

  /**
   * Saves the given rows (objects not listed are left unchanged) and, when
   * sent, the profile's 「活動の編集」 and 「データのエクスポート」. Each row is
   * normalized first (Create/Edit/Delete imply Read, Delete implies Edit).
   */
  async updateObjectPermissions(
    profileId: string,
    input: UpdateObjectPermissionsInput,
  ): Promise<ProfileObjectPermissions> {
    const trx = this.tenantDb.trx();
    const { tenantId } = this.tenantDb.auth();
    const profile = await this.findProfile(trx, profileId);
    if (profile.isAdmin) throw new AppError(409, 'PROFILE_NOT_EDITABLE');

    const ids = input.permissions.map((p) => p.objectId);
    const errors: FieldError[] = [];
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      if (seen.has(id)) errors.push({ path: `permissions.${i}.objectId`, code: 'FIELD_DUPLICATE' });
      seen.add(id);
    });
    // RLS: objects of other tenants are invisible here, so they count as unknown.
    const known = new Set(
      ids.length === 0
        ? []
        : (
            await trx
              .selectFrom('object_definitions')
              .select('id')
              .where('id', 'in', [...seen])
              .execute()
          ).map((r) => r.id),
    );
    ids.forEach((id, i) => {
      if (!known.has(id)) {
        errors.push({ path: `permissions.${i}.objectId`, code: 'FIELD_INVALID_REFERENCE' });
      }
    });
    if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);

    if (input.permissions.length > 0) {
      await trx
        .insertInto('object_permissions')
        .values(
          input.permissions.map(({ objectId, ...flags }) => {
            const p = normalizeObjectPermission(flags);
            return {
              tenant_id: tenantId,
              profile_id: profileId,
              object_id: objectId,
              can_read: p.read,
              can_create: p.create,
              can_edit: p.edit,
              can_delete: p.delete,
            };
          }),
        )
        .onConflict((oc) =>
          oc.columns(['tenant_id', 'profile_id', 'object_id']).doUpdateSet((eb) => ({
            can_read: eb.ref('excluded.can_read'),
            can_create: eb.ref('excluded.can_create'),
            can_edit: eb.ref('excluded.can_edit'),
            can_delete: eb.ref('excluded.can_delete'),
          })),
        )
        .execute();
    }
    if (input.editActivities !== undefined || input.exportData !== undefined) {
      await trx
        .updateTable('profiles')
        .set({ edit_activities: input.editActivities, export_data: input.exportData })
        .where('id', '=', profileId)
        .execute();
    }
    return this.objectPermissions(profileId);
  }

  private async findProfile(trx: Transaction<Database>, id: string): Promise<ProfileSummary> {
    const profile = await trx
      .selectFrom('profiles')
      .select([
        'id',
        'api_name as apiName',
        'label_ja as labelJa',
        'label_en as labelEn',
        'description',
        'is_admin as isAdmin',
        'is_system as isSystem',
        EDIT_ACTIVITIES,
        EXPORT_DATA,
      ])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!profile) throw new AppError(404, 'NOT_FOUND');
    return profile;
  }
}
