import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { AttachmentsService } from './attachments.service';
import { NavigationController } from './navigation.controller';
import { NotesService } from './notes.service';
import { RecordExtrasController } from './record-extras.controller';
import { RecordHistoryService } from './record-history.service';
import { RecordsController } from './records.controller';
import { RecordsService } from './records.service';

/** Records API (Milestone 4-B/C): CRUD, describe and navigation tabs of every object; history, notes and attachments (5-D). */
@Module({
  imports: [PermissionsModule],
  controllers: [RecordsController, RecordExtrasController, NavigationController],
  providers: [RecordsService, RecordHistoryService, NotesService, AttachmentsService],
})
export class RecordsModule {}
