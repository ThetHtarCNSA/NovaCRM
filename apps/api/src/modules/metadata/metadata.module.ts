import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { RollUpsModule } from '../rollups/rollups.module';
import { FieldsController } from './fields.controller';
import { FieldsService } from './fields.service';
import { FormulaController } from './formula.controller';
import { FormulaService } from './formula.service';
import { ObjectsController } from './objects.controller';
import { ObjectsService } from './objects.service';

/** Metadata engine (Setup): objects, fields, page layouts and the formula check. */
@Module({
  imports: [PermissionsModule, RollUpsModule],
  controllers: [ObjectsController, FieldsController, FormulaController],
  providers: [ObjectsService, FieldsService, FormulaService],
})
export class MetadataModule {}
