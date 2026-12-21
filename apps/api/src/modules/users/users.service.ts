import { Injectable } from '@nestjs/common';
import type { CreateUserInput, RoleSummary, UpdateUserInput, UserSummary } from '@novacrm/shared';
import { sql, type Transaction } from 'kysely';
import { AppError, type FieldError } from '../../common/app-error';
import { hashPassword } from '../../common/password';
import type { Database } from '../../database/database';
import { TenantDbService } from '../../database/tenant-db.service';

const UNIQUE_VIOLATION = '23505';
const EMAIL_INDEX = 'users_email_unique';

/** Users of the caller's tenant (Setup > Users). Admin-only (see controller). */
@Injectable()
export class UsersService {
  constructor(private readonly tenantDb: TenantDbService) {}

  async list(): Promise<UserSummary[]> {
    const rows = await this.baseQuery(this.tenantDb.trx())
      .orderBy('u.last_name')
      .orderBy('u.first_name')
      .orderBy('u.id')
      .execute();
    return rows.map(toSummary);
  }

  roles(): Promise<RoleSummary[]> {
    return this.tenantDb
      .trx()
      .selectFrom('roles')
      .select([
        'id',
        'api_name as apiName',
        'label_ja as labelJa',
        'label_en as labelEn',
        'parent_role_id as parentRoleId',
      ])
      .orderBy('label_en')
      .execute();
  }

  async create(input: CreateUserInput): Promise<UserSummary> {
    const trx = this.tenantDb.trx();
    const { tenantId } = this.tenantDb.auth();
    await this.assertReferences(trx, input);
    const passwordHash = await hashPassword(input.password);

    const row = await withEmailCheck(() =>
      trx
        .insertInto('users')
        .values({
          tenant_id: tenantId,
          email: input.email,
          last_name: input.lastName,
          first_name: input.firstName,
          profile_id: input.profileId,
          role_id: input.roleId,
          locale: input.locale,
          password_hash: passwordHash,
        })
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    return this.get(trx, row.id);
  }

  async update(id: string, input: UpdateUserInput): Promise<UserSummary> {
    const trx = this.tenantDb.trx();
    const current = await this.get(trx, id);
    await this.assertReferences(trx, input);

    if (input.profileId !== undefined && input.profileId !== current.profile.id) {
      this.assertNotSelf(id);
      if (current.profile.isAdmin && current.status === 'active') {
        const target = await trx
          .selectFrom('profiles')
          .select('is_admin')
          .where('id', '=', input.profileId)
          .executeTakeFirstOrThrow();
        if (!target.is_admin) await this.assertAnotherActiveAdmin(trx, id);
      }
    }

    const changes = {
      ...(input.email !== undefined && { email: input.email }),
      ...(input.lastName !== undefined && { last_name: input.lastName }),
      ...(input.firstName !== undefined && { first_name: input.firstName }),
      ...(input.profileId !== undefined && { profile_id: input.profileId }),
      ...(input.roleId !== undefined && { role_id: input.roleId }),
      ...(input.locale !== undefined && { locale: input.locale }),
    };
    if (Object.keys(changes).length > 0) {
      await withEmailCheck(() =>
        trx.updateTable('users').set(changes).where('id', '=', id).execute(),
      );
    }
    return this.get(trx, id);
  }

  /** Lets the user log in again (also clears a lock and the failed-login count). */
  async activate(id: string): Promise<UserSummary> {
    const trx = this.tenantDb.trx();
    await this.get(trx, id);
    this.assertNotSelf(id);
    await trx
      .updateTable('users')
      .set({ status: 'active', failed_login_count: 0, locked_until: null })
      .where('id', '=', id)
      .execute();
    return this.get(trx, id);
  }

  /** Blocks login and ends all of the user's sessions at once. */
  async deactivate(id: string): Promise<UserSummary> {
    const trx = this.tenantDb.trx();
    const current = await this.get(trx, id);
    this.assertNotSelf(id);
    if (current.profile.isAdmin && current.status === 'active') {
      await this.assertAnotherActiveAdmin(trx, id);
    }
    await trx.updateTable('users').set({ status: 'inactive' }).where('id', '=', id).execute();
    await trx.deleteFrom('sessions').where('user_id', '=', id).execute();
    return this.get(trx, id);
  }

  // --- helpers ----------------------------------------------------------------------

  private baseQuery(trx: Transaction<Database>) {
    return trx
      .selectFrom('users as u')
      .innerJoin('profiles as p', (join) =>
        join.onRef('p.tenant_id', '=', 'u.tenant_id').onRef('p.id', '=', 'u.profile_id'),
      )
      .leftJoin('roles as r', (join) =>
        join.onRef('r.tenant_id', '=', 'u.tenant_id').onRef('r.id', '=', 'u.role_id'),
      )
      .select([
        'u.id',
        'u.email',
        'u.first_name',
        'u.last_name',
        'u.status',
        'u.locale',
        'u.last_login_at',
        'p.id as profile_id',
        'p.label_ja as profile_label_ja',
        'p.label_en as profile_label_en',
        'p.is_admin as profile_is_admin',
        'r.id as role_id',
        'r.label_ja as role_label_ja',
        'r.label_en as role_label_en',
      ]);
  }

  /** The user, or 404 (users of other tenants are invisible through RLS). */
  private async get(trx: Transaction<Database>, id: string): Promise<UserSummary> {
    const row = await this.baseQuery(trx).where('u.id', '=', id).executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
    return toSummary(row);
  }

  /** profileId / roleId must name rows of this tenant. */
  private async assertReferences(
    trx: Transaction<Database>,
    input: { profileId?: string; roleId?: string | null },
  ): Promise<void> {
    const errors: FieldError[] = [];
    if (input.profileId !== undefined) {
      const found = await trx
        .selectFrom('profiles')
        .select('id')
        .where('id', '=', input.profileId)
        .executeTakeFirst();
      if (!found) errors.push({ path: 'profileId', code: 'FIELD_INVALID_REFERENCE' });
    }
    if (input.roleId) {
      const found = await trx
        .selectFrom('roles')
        .select('id')
        .where('id', '=', input.roleId)
        .executeTakeFirst();
      if (!found) errors.push({ path: 'roleId', code: 'FIELD_INVALID_REFERENCE' });
    }
    if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);
  }

  /** Admins cannot lock themselves out (deactivate or change their own profile). */
  private assertNotSelf(id: string): void {
    if (id === this.tenantDb.auth().userId) throw new AppError(409, 'USER_CANNOT_CHANGE_SELF');
  }

  /**
   * The tenant must keep at least one active admin besides `userId`.
   * Locks the active admin rows (FOR UPDATE) so two admins removing each
   * other at the same moment cannot both succeed.
   */
  private async assertAnotherActiveAdmin(trx: Transaction<Database>, userId: string) {
    const { rows } = await sql<{ id: string }>`
      select u.id
      from users u
      join profiles p on p.tenant_id = u.tenant_id and p.id = u.profile_id
      where p.is_admin and u.status = 'active'
      order by u.id
      for update of u
    `.execute(trx);
    if (!rows.some((r) => r.id !== userId)) throw new AppError(409, 'USER_LAST_ADMIN');
  }
}

/** Runs a write and turns a duplicate email into 409 USER_EMAIL_TAKEN. */
async function withEmailCheck<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error, EMAIL_INDEX)) {
      throw new AppError(409, 'USER_EMAIL_TAKEN');
    }
    throw error;
  }
}

/** A PostgreSQL unique_violation on the given index (pg's DatabaseError shape). */
function isUniqueViolation(error: unknown, constraint: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { code?: unknown; constraint?: unknown };
  return e.code === UNIQUE_VIOLATION && e.constraint === constraint;
}

function toSummary(row: {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string;
  status: UserSummary['status'];
  locale: UserSummary['locale'];
  last_login_at: Date | null;
  profile_id: string;
  profile_label_ja: string;
  profile_label_en: string;
  profile_is_admin: boolean;
  role_id: string | null;
  role_label_ja: string | null;
  role_label_en: string | null;
}): UserSummary {
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    status: row.status,
    locale: row.locale,
    lastLoginAt: row.last_login_at ? row.last_login_at.toISOString() : null,
    profile: {
      id: row.profile_id,
      labelJa: row.profile_label_ja,
      labelEn: row.profile_label_en,
      isAdmin: row.profile_is_admin,
    },
    role:
      row.role_id && row.role_label_ja !== null && row.role_label_en !== null
        ? { id: row.role_id, labelJa: row.role_label_ja, labelEn: row.role_label_en }
        : null,
  };
}
