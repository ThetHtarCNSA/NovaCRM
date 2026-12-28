import { type DateContext, dateContext, DEFAULT_FISCAL_YEAR_START_MONTH } from '@novacrm/shared';
import type { Transaction } from 'kysely';
import type { Database } from '../../database/database';

/** Today (Asia/Tokyo) and the tenant's fiscal year, for relative dates. The transaction has the tenant (RLS). */
export async function loadDateContext(trx: Transaction<Database>): Promise<DateContext> {
  const row = await trx
    .selectFrom('tenant_settings')
    .select('fiscal_year_start_month')
    .executeTakeFirst();
  return dateContext(row?.fiscal_year_start_month ?? DEFAULT_FISCAL_YEAR_START_MONTH);
}
