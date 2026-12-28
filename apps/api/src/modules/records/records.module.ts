import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { AttachmentsService } from './attachments.service';
import { ListViewsController } from './list-views.controller';
import { ListViewsService } from './list-views.service';
import { NotesService } from './notes.service';
import { RecordBoardsService } from './record-boards.service';
import { RecordExtrasController } from './record-extras.controller';
import { RecordHistoryService } from './record-history.service';
import { RecordsController } from './records.controller';
import { RecordsService } from './records.service';

/** Records API (Milestone 4-B/C): CRUD and describe of every object; history, notes and attachments (5-D). */
@Module({
  imports: [PermissionsModule],
  controllers: [ListViewsController, RecordsController, RecordExtrasController],
  providers: [
    RecordsService,
    RecordBoardsService,
    ListViewsService,
    RecordHistoryService,
    NotesService,
    AttachmentsService,
  ],
  exports: [RecordsService],
})
export class RecordsModule {}
