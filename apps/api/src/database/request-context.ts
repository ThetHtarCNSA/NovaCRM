import { AsyncLocalStorage } from 'node:async_hooks';
import type { Transaction } from 'kysely';
import type { AuthContext } from '../common/http';
import type { Database } from './database';

export interface RequestContext {
  auth: AuthContext;
  /** The request's transaction, with app.tenant_id = auth.tenantId (RLS). */
  trx: Transaction<Database>;
}

/** Holds the current authenticated request's context (set by TenantContextInterceptor). */
export const requestContext = new AsyncLocalStorage<RequestContext>();
