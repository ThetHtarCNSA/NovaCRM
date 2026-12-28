import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  type FieldReportUsage,
  type Report,
  type ReportDefinition,
  reportDefinitionSchema,
  type ReportResult,
  type ReportSummary,
  type ReportType,
  type SaveReportInput,
  saveReportSchema,
} from '@novacrm/shared';
import { CSV_CONTENT_TYPE } from '../../common/csv';
import type { HttpResponse } from '../../common/http';
import { IdParamPipe } from '../../common/id-param.pipe';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AdminOnly } from '../permissions/admin.guard';
import { contentDisposition } from '../records/attachment-file';
import { ReportsService } from './reports.service';

const localeOf = (locale: unknown) => (locale === 'en' ? 'en' : 'ja');

/** `locale` = the language of labels and values. */
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  list(@Query('locale') locale?: string): Promise<ReportSummary[]> {
    return this.reports.list(localeOf(locale));
  }

  @Get('types')
  types(): Promise<ReportType[]> {
    return this.reports.types();
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(saveReportSchema)) body: SaveReportInput,
    @Query('locale') locale?: string,
  ): Promise<Report> {
    return this.reports.create(body, locale);
  }

  /** Runs a report that is not saved. */
  @Post('run')
  @HttpCode(200)
  runDefinition(
    @Body(new ZodValidationPipe(reportDefinitionSchema)) body: ReportDefinition,
    @Query('locale') locale?: string,
  ): Promise<ReportResult> {
    return this.reports.runDefinition(body, locale);
  }

  @Get(':id')
  get(@Param('id', IdParamPipe) id: string, @Query('locale') locale?: string): Promise<Report> {
    return this.reports.get(id, locale);
  }

  @Get(':id/run')
  run(
    @Param('id', IdParamPipe) id: string,
    @Query('locale') locale?: string,
  ): Promise<ReportResult> {
    return this.reports.runSaved(id, locale);
  }

  @Get(':id/export')
  async exportCsv(
    @Param('id', IdParamPipe) id: string,
    @Query('locale') locale: string | undefined,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<StreamableFile> {
    const { fileName, content } = await this.reports.exportCsv(id, locale);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Buffer.from(content, 'utf8'), {
      type: CSV_CONTENT_TYPE,
      disposition: contentDisposition(fileName),
    });
  }

  @Put(':id')
  update(
    @Param('id', IdParamPipe) id: string,
    @Body(new ZodValidationPipe(saveReportSchema)) body: SaveReportInput,
    @Query('locale') locale?: string,
  ): Promise<Report> {
    return this.reports.update(id, body, locale);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', IdParamPipe) id: string): Promise<void> {
    return this.reports.remove(id);
  }
}

@AdminOnly()
@Controller('metadata/objects/:objectApiName/fields/:fieldApiName/reports')
export class FieldReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  usage(
    @Param('objectApiName') objectApiName: string,
    @Param('fieldApiName') fieldApiName: string,
    @Query('locale') locale?: string,
  ): Promise<FieldReportUsage[]> {
    return this.reports.fieldUsage(objectApiName, fieldApiName, localeOf(locale));
  }
}
