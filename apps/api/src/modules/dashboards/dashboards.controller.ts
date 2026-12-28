import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import {
  type ChooseDashboardInput,
  chooseDashboardSchema,
  type Dashboard,
  type DashboardComponentResult,
  type DashboardList,
  type DefaultDashboardInput,
  defaultDashboardSchema,
  type ReportDashboardUsage,
  type SaveDashboardInput,
  saveDashboardSchema,
} from '@novacrm/shared';
import { IdParamPipe } from '../../common/id-param.pipe';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AdminOnly } from '../permissions/admin.guard';
import { DashboardsService } from './dashboards.service';

/** `locale` = the language of names and values. */
@Controller('dashboards')
export class DashboardsController {
  constructor(private readonly dashboards: DashboardsService) {}

  @Get()
  list(@Query('locale') locale?: string): Promise<DashboardList> {
    return this.dashboards.list(locale);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(saveDashboardSchema)) body: SaveDashboardInput,
    @Query('locale') locale?: string,
  ): Promise<Dashboard> {
    return this.dashboards.create(body, locale);
  }

  /** The caller's dashboard for the home page; null = follow the default. */
  @Put('home')
  chooseHome(
    @Body(new ZodValidationPipe(chooseDashboardSchema)) body: ChooseDashboardInput,
    @Query('locale') locale?: string,
  ): Promise<DashboardList> {
    return this.dashboards.chooseHome(body.dashboardId, locale);
  }

  /** The tenant's default for the home page. */
  @AdminOnly()
  @Put('default')
  setDefault(
    @Body(new ZodValidationPipe(defaultDashboardSchema)) body: DefaultDashboardInput,
    @Query('locale') locale?: string,
  ): Promise<DashboardList> {
    return this.dashboards.setDefault(body.dashboardId, locale);
  }

  @Get(':id')
  get(@Param('id', IdParamPipe) id: string, @Query('locale') locale?: string): Promise<Dashboard> {
    return this.dashboards.get(id, locale);
  }

  @Put(':id')
  update(
    @Param('id', IdParamPipe) id: string,
    @Body(new ZodValidationPipe(saveDashboardSchema)) body: SaveDashboardInput,
    @Query('locale') locale?: string,
  ): Promise<Dashboard> {
    return this.dashboards.update(id, body, locale);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', IdParamPipe) id: string): Promise<void> {
    return this.dashboards.remove(id);
  }

  /** One component, as the caller; `refresh=1` skips the cache. */
  @Get(':id/components/:componentId/run')
  run(
    @Param('id', IdParamPipe) id: string,
    @Param('componentId', IdParamPipe) componentId: string,
    @Query('locale') locale?: string,
    @Query('refresh') refresh?: string,
  ): Promise<DashboardComponentResult> {
    return this.dashboards.run(id, componentId, locale, refresh === '1');
  }
}

@Controller('reports/:id/dashboards')
export class ReportDashboardsController {
  constructor(private readonly dashboards: DashboardsService) {}

  @Get()
  usage(@Param('id', IdParamPipe) id: string): Promise<ReportDashboardUsage> {
    return this.dashboards.reportUsage(id);
  }
}
