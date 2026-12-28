import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DASHBOARD_LIMITS, type DashboardComponentResult } from '@novacrm/shared';
import type { Redis } from 'ioredis';
import { sql } from 'kysely';
import { getEnv } from '../../config/env';
import { REDIS } from '../../database/database.tokens';
import { TenantDbService } from '../../database/tenant-db.service';

interface Entry extends DashboardComponentResult {
  /** permissionStamp() before the report ran. */
  permissions: string;
  /** What ran: another definition, day or fiscal year is another result. */
  definition: string;
}

/**
 * Results of dashboard components, 5 minutes per user: one Redis hash per
 * user, one field per component and language.
 *
 * Every entry carries the user's permission stamp, read BEFORE its report ran.
 * When the stamp has changed, the user's whole cache is deleted and nothing of
 * it is served, however the permissions were changed (setup screens, SQL, a
 * new profile) and also when a slow report finishes after the change.
 *
 * The cache is only a shortcut: without Redis every component just runs.
 */
@Injectable()
export class DashboardCache {
  private readonly logger = new Logger(DashboardCache.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly tenantDb: TenantDbService,
  ) {}

  /** Changes whenever the caller's profile, or what it may see, changes. */
  async permissionStamp(): Promise<string> {
    const { profileId } = this.tenantDb.auth();
    const { rows } = await sql<{ stamp: string }>`
      select concat_ws('|',
        ${profileId}::text,
        (select md5(p::text) from profiles p where p.id = ${profileId}::uuid),
        (select md5(string_agg(o::text, '' order by o.object_id))
         from object_permissions o where o.profile_id = ${profileId}::uuid),
        (select md5(string_agg(f::text, '' order by f.field_id))
         from field_permissions f where f.profile_id = ${profileId}::uuid),
        (select md5(string_agg(d.id::text || d.deployment_status || d.allow_reports, '' order by d.id))
         from object_definitions d)
      ) as stamp
    `.execute(this.tenantDb.trx());
    return rows[0]!.stamp;
  }

  async get(
    componentId: string,
    locale: string,
    permissions: string,
    definition: unknown,
  ): Promise<DashboardComponentResult | null> {
    try {
      const text = await this.redis.hget(this.key(), `${componentId}:${locale}`);
      if (text === null) return null;
      const entry = JSON.parse(text) as Entry;
      if (entry.permissions !== permissions) {
        await this.redis.del(this.key());
        return null;
      }
      const age = Date.now() - Date.parse(entry.ranAt);
      if (entry.definition !== digest(definition) || age >= DASHBOARD_LIMITS.cacheSeconds * 1000) {
        return null;
      }
      return { ranAt: entry.ranAt, result: entry.result };
    } catch (error) {
      this.logger.warn(`dashboard cache not read: ${(error as Error).message}`);
      return null;
    }
  }

  async set(
    componentId: string,
    locale: string,
    permissions: string,
    definition: unknown,
    result: DashboardComponentResult,
  ): Promise<void> {
    const entry: Entry = { ...result, permissions, definition: digest(definition) };
    try {
      await this.redis
        .multi()
        .hset(this.key(), `${componentId}:${locale}`, JSON.stringify(entry))
        .expire(this.key(), DASHBOARD_LIMITS.cacheSeconds)
        .exec();
    } catch (error) {
      this.logger.warn(`dashboard cache not written: ${(error as Error).message}`);
    }
  }

  private key(): string {
    const { tenantId, userId } = this.tenantDb.auth();
    return `${getEnv().BULLMQ_PREFIX}:dashboard:${tenantId}:${userId}`;
  }
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
