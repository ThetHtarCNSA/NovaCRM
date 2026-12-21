import { Inject, Injectable } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import type { Database } from './database';
import { DATABASE } from './database.tokens';
import { withTenant } from './tenant-context';

/**
 * Entry point for all tenant data access in the API.
 * Every query must run inside `run(tenantId, trx => ...)` so RLS applies.
 * (Milestone 2-B wires the tenant id from the session cookie.)
 */
@Injectable()
export class TenantDbService {
  constructor(@Inject(DATABASE) private readonly db: Kysely<Database>) {}

  run<T>(tenantId: string, fn: (trx: Transaction<Database>) => Promise<T>): Promise<T> {
    return withTenant(this.db, tenantId, fn);
  }
}
