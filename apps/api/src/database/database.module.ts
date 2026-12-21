import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { Kysely } from 'kysely';
import { getEnv } from '../config/env';
import { createDatabase, type Database } from './database';
import { DATABASE, REDIS } from './database.tokens';
import { TenantDbService } from './tenant-db.service';

export { DATABASE, REDIS } from './database.tokens';

@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      // The API never uses the owner role: RLS only applies to the app role.
      useFactory: () => createDatabase(getEnv().DATABASE_APP_URL),
    },
    {
      provide: REDIS,
      useFactory: () =>
        new Redis(getEnv().REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 }),
    },
    TenantDbService,
  ],
  exports: [DATABASE, REDIS, TenantDbService],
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
