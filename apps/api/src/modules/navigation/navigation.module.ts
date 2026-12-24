import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { NavigationController } from './navigation.controller';
import { NavigationService } from './navigation.service';

@Module({
  imports: [PermissionsModule],
  controllers: [NavigationController],
  providers: [NavigationService],
})
export class NavigationModule {}
