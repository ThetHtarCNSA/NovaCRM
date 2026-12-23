import { Inject, Injectable } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import type { AuthContext } from '../common/http';
import type { Database } from './database';
import { DATABASE } from './database.tokens';
import { requestContext } from './request-context';
import { withTenant } from './tenant-context';

/**
 * Entry point for all tenant data access in the API. Every query runs with
 * app.tenant_id set, so RLS applies:
 * - inside an authenticated request: `trx()` (the request's transaction,
 *   opened by TenantContextInterceptor from the session's tenant);
 * - outside a request (login, jobs): `run(tenantId, trx => ...)`.
 */
@Injectable()
export class TenantDbService {
  constructor(@Inject(DATABASE) private readonly db: Kysely<Database>) {}

  run<T>(tenantId: string, fn: (trx: Transaction<Database>) => Promise<T>): Promise<T> {
    return withTenant(this.db, tenantId, fn);
  }

  /** The current request's tenant transaction. Throws if there is none. */
  trx(): Transaction<Database> {
    return this.context().trx;
  }

  /**
   * Runs `callback` after the current request's transaction commits (not at
   * all when it rolls back). Throws if there is no request.
   */
  afterCommit(callback: () => Promise<void>): void {
    this.context().afterCommit.push(callback);
  }

  /** The current request's authenticated caller. Throws if there is none. */
  auth(): AuthContext {
    return this.context().auth;
  }

  private context() {
    const ctx = requestContext.getStore();
    if (!ctx) {
      throw new Error('No tenant context: this code must run inside an authenticated request.');
    }
    return ctx;
  }
}
