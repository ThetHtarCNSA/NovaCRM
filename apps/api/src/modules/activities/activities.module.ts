import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { RecordsModule } from '../records/records.module';
import { ActivitiesController, RecordActivitiesController } from './activities.controller';
import { ActivitiesService } from './activities.service';

/** ToDos and events of records, and 自分の ToDo (Milestone 6-D). */
@Module({
  imports: [PermissionsModule, RecordsModule],
  controllers: [ActivitiesController, RecordActivitiesController],
  providers: [ActivitiesService],
})
export class ActivitiesModule {}
