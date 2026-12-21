import { type Kysely, sql, type Transaction } from 'kysely';
import { z } from 'zod';
import type { Database } from './database';

const tenantIdSchema = z.uuid();

/**
 * Runs `fn` inside one transaction whose RLS tenant is `tenantId`.
 *
 * Equivalent to `SET LOCAL app.tenant_id = '<id>'`, but uses
 * `set_config(..., is_local => true)` so the value is a bound parameter
 * (SET cannot take parameters). The setting ends with the transaction, so a
 * pooled connection never leaks one tenant's context into the next request.
 */
export async function withTenant<T>(
  db: Kysely<Database>,
  tenantId: string,
  fn: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  const id = tenantIdSchema.parse(tenantId);
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.tenant_id', ${id}, true)`.execute(trx);
    return fn(trx);
  });
}
