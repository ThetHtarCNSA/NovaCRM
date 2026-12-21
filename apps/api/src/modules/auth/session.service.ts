import { Inject, Injectable } from '@nestjs/common';
import { type Kysely, sql, type Transaction } from 'kysely';
import { getEnv } from '../../config/env';
import type { AuthContext, HttpRequest } from '../../common/http';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.tokens';
import { TenantDbService } from '../../database/tenant-db.service';
import {
  type CookieSettings,
  cookieSettings,
  generateSessionToken,
  hashSessionToken,
  isWellFormedToken,
  parseCookies,
  serializeClearedCookie,
  serializeSessionCookie,
} from './session-cookie';

/** last_seen_at is written at most this often per session. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export interface NewSession {
  token: string;
  expiresAt: Date;
  /** Set for "remember me" sessions only (persistent cookie). */
  maxAgeSeconds?: number;
}

interface SessionRow {
  session_id: string;
  tenant_id: string;
  user_id: string;
  profile_id: string;
  profile_is_admin: boolean;
  expires_at: Date;
  last_seen_at: Date | null;
}

/** Creates, resolves and ends login sessions (opaque cookie token, hashed in DB). */
@Injectable()
export class SessionService {
  private readonly cookie: CookieSettings;
  private readonly ttlMs: number;
  private readonly rememberMs: number;

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    private readonly tenantDb: TenantDbService,
  ) {
    const env = getEnv();
    this.cookie = cookieSettings(env.NODE_ENV);
    this.ttlMs = env.SESSION_TTL_HOURS * 60 * 60 * 1000;
    this.rememberMs = env.SESSION_REMEMBER_DAYS * 24 * 60 * 60 * 1000;
  }

  /** The session token in the request's cookie, if any. */
  tokenFrom(req: HttpRequest): string | undefined {
    return parseCookies(req.headers.cookie).get(this.cookie.name);
  }

  /**
   * Resolves a token to its session. Runs before any tenant context exists,
   * so it uses the SECURITY DEFINER function auth_find_session().
   */
  async resolve(token: string | undefined): Promise<AuthContext | null> {
    if (!isWellFormedToken(token)) return null;
    const { rows } = await sql<SessionRow>`
      select * from auth_find_session(${hashSessionToken(token)})
    `.execute(this.db);
    const row = rows[0];
    if (!row) return null;

    if (!row.last_seen_at || Date.now() - row.last_seen_at.getTime() > TOUCH_INTERVAL_MS) {
      await this.tenantDb.run(row.tenant_id, (trx) =>
        trx
          .updateTable('sessions')
          .set({ last_seen_at: sql<Date>`now()` })
          .where('id', '=', row.session_id)
          .execute(),
      );
    }
    return {
      sessionId: row.session_id,
      tenantId: row.tenant_id,
      userId: row.user_id,
      profileId: row.profile_id,
      isAdmin: row.profile_is_admin,
    };
  }

  /**
   * Starts a session with a brand-new random token (never reuses one the
   * client sent, so a planted cookie cannot be fixed onto the login).
   * `trx` must already be in the user's tenant context.
   */
  async create(
    trx: Transaction<Database>,
    input: {
      tenantId: string;
      userId: string;
      rememberMe: boolean;
      ipAddress: string | null;
      userAgent: string | null;
    },
  ): Promise<NewSession> {
    const token = generateSessionToken();
    const lifetimeMs = input.rememberMe ? this.rememberMs : this.ttlMs;
    const expiresAt = new Date(Date.now() + lifetimeMs);
    await trx
      .insertInto('sessions')
      .values({
        tenant_id: input.tenantId,
        user_id: input.userId,
        token_hash: hashSessionToken(token),
        expires_at: expiresAt,
        last_seen_at: new Date(),
        ip_address: input.ipAddress,
        user_agent: input.userAgent,
      })
      .execute();
    return input.rememberMe
      ? { token, expiresAt, maxAgeSeconds: lifetimeMs / 1000 }
      : { token, expiresAt };
  }

  /** Deletes the session the token belongs to (within the trx's tenant). */
  async revokeToken(trx: Transaction<Database>, token: string | undefined): Promise<void> {
    if (!isWellFormedToken(token)) return;
    await trx.deleteFrom('sessions').where('token_hash', '=', hashSessionToken(token)).execute();
  }

  async revoke(trx: Transaction<Database>, sessionId: string): Promise<void> {
    await trx.deleteFrom('sessions').where('id', '=', sessionId).execute();
  }

  setCookieHeader(session: NewSession): string {
    return serializeSessionCookie(this.cookie, session.token, session.maxAgeSeconds);
  }

  clearCookieHeader(): string {
    return serializeClearedCookie(this.cookie);
  }
}
