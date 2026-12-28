import { Inject, Injectable } from '@nestjs/common';
import type { AuthMe, LoginInput } from '@novacrm/shared';
import { type Kysely, sql, type Transaction } from 'kysely';
import { AppError } from '../../common/app-error';
import { hashPassword, verifyPassword } from '../../common/password';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.tokens';
import { TenantDbService } from '../../database/tenant-db.service';
import { type NewSession, SessionService } from './session.service';

/** Failed logins in a row that lock the account. */
export const MAX_FAILED_LOGINS = 5;
/** How long a failed-login lock lasts. */
export const LOCK_MINUTES = 15;

interface LoginRow {
  user_id: string;
  tenant_id: string;
  password_hash: string | null;
  status: 'active' | 'inactive' | 'locked';
  /** locked_until > now(), evaluated by the database clock. */
  is_temporarily_locked: boolean;
}

export interface LoginMeta {
  ipAddress: string | null;
  userAgent: string | null;
  /** Session token the client already had, if any; it is revoked on login. */
  previousToken: string | undefined;
}

const invalidCredentials = () => new AppError(401, 'AUTH_INVALID_CREDENTIALS');
const temporarilyLocked = () => new AppError(423, 'AUTH_ACCOUNT_LOCKED', { minutes: LOCK_MINUTES });
const lockedByAdmin = () => new AppError(423, 'AUTH_ACCOUNT_LOCKED_BY_ADMIN');

@Injectable()
export class AuthService {
  /** Hash used to spend the same argon2 time when the email is unknown. */
  private dummyHash: Promise<string> | undefined;

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    private readonly tenantDb: TenantDbService,
    private readonly sessions: SessionService,
  ) {}

  async login(input: LoginInput, meta: LoginMeta): Promise<{ session: NewSession; me: AuthMe }> {
    // The tenant is unknown before login: look the user up via the
    // SECURITY DEFINER function, then continue inside the user's tenant.
    const { rows } = await sql<LoginRow>`
      select user_id, tenant_id, password_hash, status,
             coalesce(locked_until > now(), false) as is_temporarily_locked
      from auth_find_user_for_login(${input.email})
    `.execute(this.db);
    const user = rows[0];

    if (!user || user.password_hash === null || user.status === 'inactive') {
      await this.spendPasswordCheckTime(input.password);
      throw invalidCredentials();
    }
    if (user.status === 'locked') throw lockedByAdmin();
    // While locked, the password is not even checked (no guessing during the lock).
    if (user.is_temporarily_locked) throw temporarilyLocked();

    if (!(await verifyPassword(user.password_hash, input.password))) {
      const lockedNow = await this.tenantDb.run(user.tenant_id, (trx) =>
        this.recordFailedLogin(trx, user.user_id),
      );
      throw lockedNow ? temporarilyLocked() : invalidCredentials();
    }

    return this.tenantDb.run(user.tenant_id, async (trx) => {
      await trx
        .updateTable('users')
        .set({ failed_login_count: 0, locked_until: null, last_login_at: sql<Date>`now()` })
        .where('id', '=', user.user_id)
        .execute();
      await this.sessions.revokeToken(trx, meta.previousToken);
      const session = await this.sessions.create(trx, {
        tenantId: user.tenant_id,
        userId: user.user_id,
        rememberMe: input.rememberMe,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      const me = await this.loadMe(trx, user.user_id);
      return { session, me };
    });
  }

  /** Ends the current request's session. */
  async logout(): Promise<void> {
    await this.sessions.revoke(this.tenantDb.trx(), this.tenantDb.auth().sessionId);
  }

  /** The current request's user, tenant, profile, role and locale. */
  me(): Promise<AuthMe> {
    return this.loadMe(this.tenantDb.trx(), this.tenantDb.auth().userId);
  }

  /**
   * Counts one failed login in a single atomic UPDATE (safe under concurrent
   * attempts). The attempt that reaches MAX_FAILED_LOGINS sets locked_until
   * and resets the counter, so a fresh count starts when the lock ends.
   * Returns true when the account is locked after this attempt.
   */
  private async recordFailedLogin(trx: Transaction<Database>, userId: string): Promise<boolean> {
    const { rows } = await sql<{ locked: boolean }>`
      update users set
        failed_login_count = case when failed_login_count + 1 >= ${MAX_FAILED_LOGINS}
                                  then 0 else failed_login_count + 1 end,
        locked_until       = case when failed_login_count + 1 >= ${MAX_FAILED_LOGINS}
                                  then now() + make_interval(mins => ${LOCK_MINUTES})
                                  else locked_until end
      where id = ${userId}
        and (locked_until is null or locked_until <= now())
      returning coalesce(locked_until > now(), false) as locked
    `.execute(trx);
    // No row: a concurrent attempt locked the account first.
    return rows[0]?.locked ?? true;
  }

  private async loadMe(trx: Transaction<Database>, userId: string): Promise<AuthMe> {
    const row = await trx
      .selectFrom('users as u')
      .innerJoin('tenants as t', 't.id', 'u.tenant_id')
      .innerJoin('profiles as p', (join) =>
        join.onRef('p.tenant_id', '=', 'u.tenant_id').onRef('p.id', '=', 'u.profile_id'),
      )
      .leftJoin('roles as r', (join) =>
        join.onRef('r.tenant_id', '=', 'u.tenant_id').onRef('r.id', '=', 'u.role_id'),
      )
      .select([
        'u.id as userId',
        'u.email',
        'u.first_name as firstName',
        'u.last_name as lastName',
        'u.time_zone as timeZone',
        'u.locale',
        't.id as tenantId',
        't.name as tenantName',
        't.slug as tenantSlug',
        'p.id as profileId',
        'p.api_name as profileApiName',
        'p.label_ja as profileLabelJa',
        'p.label_en as profileLabelEn',
        'p.is_admin as profileIsAdmin',
        'p.edit_activities as profileEditActivities',
        'p.export_data as profileExportData',
        'r.id as roleId',
        'r.api_name as roleApiName',
        'r.label_ja as roleLabelJa',
        'r.label_en as roleLabelEn',
      ])
      .where('u.id', '=', userId)
      .executeTakeFirst();
    if (!row) throw new AppError(401, 'AUTH_UNAUTHENTICATED');

    return {
      user: {
        id: row.userId,
        email: row.email,
        firstName: row.firstName,
        lastName: row.lastName,
        timeZone: row.timeZone,
      },
      tenant: { id: row.tenantId, name: row.tenantName, slug: row.tenantSlug },
      profile: {
        id: row.profileId,
        apiName: row.profileApiName,
        labelJa: row.profileLabelJa,
        labelEn: row.profileLabelEn,
        isAdmin: row.profileIsAdmin,
        editActivities: row.profileIsAdmin || row.profileEditActivities,
        exportData: row.profileIsAdmin || row.profileExportData,
      },
      role:
        row.roleId && row.roleApiName && row.roleLabelJa && row.roleLabelEn
          ? {
              id: row.roleId,
              apiName: row.roleApiName,
              labelJa: row.roleLabelJa,
              labelEn: row.roleLabelEn,
            }
          : null,
      locale: row.locale,
    };
  }

  private async spendPasswordCheckTime(password: string): Promise<void> {
    this.dummyHash ??= hashPassword('novacrm-timing-equalizer');
    await verifyPassword(await this.dummyHash, password);
  }
}
