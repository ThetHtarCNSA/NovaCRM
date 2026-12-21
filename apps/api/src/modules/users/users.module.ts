import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { RolesController, UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [PermissionsModule],
  controllers: [UsersController, RolesController],
  providers: [UsersService],
})
export class UsersModule {}
