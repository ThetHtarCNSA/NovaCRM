import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { FieldsController } from './fields.controller';
import { FieldsService } from './fields.service';
import { ObjectsController } from './objects.controller';
import { ObjectsService } from './objects.service';

/** Metadata engine (Setup): objects, fields and page layouts. */
@Module({
  imports: [PermissionsModule],
  controllers: [ObjectsController, FieldsController],
  providers: [ObjectsService, FieldsService],
})
export class MetadataModule {}
