import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { RecordsModule } from '../records/records.module';
import { FieldReportsController, ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** Reports (milestone 6-F). */
@Module({
  imports: [PermissionsModule, RecordsModule],
  controllers: [ReportsController, FieldReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
