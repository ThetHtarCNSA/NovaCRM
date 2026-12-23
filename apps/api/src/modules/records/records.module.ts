import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { RecordsController } from './records.controller';
import { RecordsService } from './records.service';

/** Records API (Milestone 4-B): CRUD of records of every object. */
@Module({
  imports: [PermissionsModule],
  controllers: [RecordsController],
  providers: [RecordsService],
})
export class RecordsModule {}
