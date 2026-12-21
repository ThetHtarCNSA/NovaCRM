import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { Kysely } from 'kysely';
import { getEnv } from '../config/env';
import { createDatabase, type Database } from './database';

export const DATABASE = Symbol('DATABASE');
export const REDIS = Symbol('REDIS');

@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      useFactory: () => createDatabase(getEnv().DATABASE_URL),
    },
    {
      provide: REDIS,
      useFactory: () =>
        new Redis(getEnv().REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 }),
    },
  ],
  exports: [DATABASE, REDIS],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.db.destroy();
    this.redis.disconnect();
  }
}
