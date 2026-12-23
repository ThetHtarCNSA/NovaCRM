import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { NavigationController } from './navigation.controller';
import { RecordsController } from './records.controller';
import { RecordsService } from './records.service';

/** Records API (Milestone 4-B/C): CRUD, describe and navigation tabs of every object. */
@Module({
  imports: [PermissionsModule],
  controllers: [RecordsController, NavigationController],
  providers: [RecordsService],
})
export class RecordsModule {}
