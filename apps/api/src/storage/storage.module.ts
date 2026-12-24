import { Global, Module } from '@nestjs/common';
import { getEnv } from '../config/env';
import { LocalStorageService } from './local-storage.service';
import { StorageService } from './storage.service';

/** File storage. Production (S3) replaces the factory; callers only know StorageService. */
@Global()
@Module({
  providers: [
    {
      provide: StorageService,
      useFactory: () => new LocalStorageService(getEnv().STORAGE_DIR),
    },
  ],
  exports: [StorageService],
})
export class StorageModule {}
