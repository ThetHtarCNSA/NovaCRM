import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { ReportsModule } from '../reports/reports.module';
import { DashboardCache } from './dashboard-cache';
import { DashboardsController, ReportDashboardsController } from './dashboards.controller';
import { DashboardsService } from './dashboards.service';

/** Dashboards and the home page (milestone 6-G). */
@Module({
  imports: [PermissionsModule, ReportsModule],
  controllers: [DashboardsController, ReportDashboardsController],
  providers: [DashboardsService, DashboardCache],
})
export class DashboardsModule {}
