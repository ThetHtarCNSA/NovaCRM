import { Injectable } from '@nestjs/common';
import { type RecentRecordsResponse, SEARCH_LIMITS } from '@novacrm/shared';
import { sql } from 'kysely';
import { TenantDbService } from '../../database/tenant-db.service';
import { RecordsService } from '../records/records.service';
import { toSearchObject } from './search-match';

/** 最近使ったデータ: the records each user opened last. */
@Injectable()
export class RecentRecordsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly records: RecordsService,
  ) {}

  /** Same access rules as reading the record; keeps the user's newest SEARCH_LIMITS.recentKept. */
  async viewed(objectApiName: string, id: string): Promise<void> {
    const { record } = await this.records.open(objectApiName, id, 'read');
    const trx = this.tenantDb.trx();
    const { tenantId, userId } = this.tenantDb.auth();
    // Two pages opened at once: one after the other, so the limit always holds.
    await sql`select pg_advisory_xact_lock(hashtextextended(${`recent_records:${userId}`}, 0))`.execute(
      trx,
    );
    const now = sql<Date>`clock_timestamp()`;
    await trx
      .insertInto('recent_records')
      .values({ tenant_id: tenantId, user_id: userId, record_id: record.id, viewed_at: now })
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'user_id', 'record_id']).doUpdateSet({ viewed_at: now }),
      )
      .execute();
    await trx
      .deleteFrom('recent_records')
      .where('user_id', '=', userId)
      .where('record_id', 'in', (eb) =>
        eb
          .selectFrom('recent_records')
          .select('record_id')
          .where('user_id', '=', userId)
          .orderBy('viewed_at', 'desc')
          .orderBy('record_id', 'desc')
          .offset(SEARCH_LIMITS.recentKept),
      )
      .execute();
  }

  /** Newest first; deleted records and objects the caller cannot read (any more) are left out. */
  async list(): Promise<RecentRecordsResponse> {
    const trx = this.tenantDb.trx();
    const rows = await trx
      .selectFrom('recent_records as v')
      .innerJoin('records as r', 'r.id', 'v.record_id')
      .select(['r.id', 'r.name', 'r.object_id', 'v.viewed_at'])
      .where('v.user_id', '=', this.tenantDb.auth().userId)
      .where('r.is_deleted', '=', false)
      .orderBy('v.viewed_at', 'desc')
      .orderBy('r.id', 'desc')
      .execute();
    if (rows.length === 0) return { records: [] };
    const objects = await trx
      .selectFrom('object_definitions')
      .selectAll()
      .where('id', 'in', [...new Set(rows.map((r) => r.object_id))])
      .execute();
    const readable = new Map<string, (typeof objects)[number]>();
    for (const object of objects) {
      if (await this.records.isReadable(object)) readable.set(object.id, object);
    }
    return {
      records: rows
        .flatMap((r) => {
          const object = readable.get(r.object_id);
          return object
            ? [
                {
                  object: toSearchObject(object),
                  id: r.id,
                  name: r.name,
                  viewedAt: r.viewed_at.toISOString(),
                },
              ]
            : [];
        })
        .slice(0, SEARCH_LIMITS.recentLimit),
    };
  }
}
