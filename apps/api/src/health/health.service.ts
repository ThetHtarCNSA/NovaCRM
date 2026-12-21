import { Inject, Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { Kysely, sql } from 'kysely';
import type { Database } from '../database/database';
import { DATABASE, REDIS } from '../database/database.module';

export type CheckStatus = 'up' | 'down';

export interface HealthResult {
  status: 'ok' | 'error';
  checks: { database: CheckStatus; redis: CheckStatus };
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async check(): Promise<HealthResult> {
    const [database, redis] = await Promise.all([this.checkDatabase(), this.checkRedis()]);
    const status = database === 'up' && redis === 'up' ? 'ok' : 'error';
    return { status, checks: { database, redis } };
  }

  private async checkDatabase(): Promise<CheckStatus> {
    try {
      await sql`select 1`.execute(this.db);
      return 'up';
    } catch {
      return 'down';
    }
  }

  private async checkRedis(): Promise<CheckStatus> {
    try {
      if (this.redis.status === 'wait') await this.redis.connect();
      return (await this.redis.ping()) === 'PONG' ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }
}
