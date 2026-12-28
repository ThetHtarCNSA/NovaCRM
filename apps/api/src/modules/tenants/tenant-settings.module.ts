import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { TenantSettingsController } from './tenant-settings.controller';

@Module({ imports: [PermissionsModule], controllers: [TenantSettingsController] })
export class TenantSettingsModule {}
