import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { ObjectsController } from './objects.controller';
import { ObjectsService } from './objects.service';

/** Metadata engine (Setup): objects now; fields and layouts follow. */
@Module({
  imports: [PermissionsModule],
  controllers: [ObjectsController],
  providers: [ObjectsService],
})
export class MetadataModule {}
