import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { UserLookupController } from './user-lookup.controller';
import { UserLookupService } from './user-lookup.service';
import { RolesController, UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [PermissionsModule],
  controllers: [UserLookupController, UsersController, RolesController],
  providers: [UsersService, UserLookupService],
})
export class UsersModule {}
