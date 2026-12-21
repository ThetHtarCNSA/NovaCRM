import { Module } from '@nestjs/common';
import { AdminGuard } from './admin.guard';
import { PermissionService } from './permission.service';
import { ProfilesController } from './profiles.controller';
import { ProfilesService } from './profiles.service';

@Module({
  controllers: [ProfilesController],
  providers: [AdminGuard, PermissionService, ProfilesService],
  exports: [AdminGuard, PermissionService],
})
export class PermissionsModule {}
