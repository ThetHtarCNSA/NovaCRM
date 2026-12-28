import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  type KanbanResponse,
  type RecordDeletePreview,
  type RecordDeleteResult,
  type RecordDetail,
  type RecordListResponse,
  type RecordObjectDescribe,
  type RecordWriteInput,
  recordWriteSchema,
  type RelatedListPage,
  type RelatedListsResponse,
} from '@novacrm/shared';
import { IdParamPipe } from '../../common/id-param.pipe';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CSV_CONTENT_TYPE } from '../../common/csv';
import type { HttpResponse } from '../../common/http';
import { contentDisposition } from './attachment-file';
import { RecordBoardsService } from './record-boards.service';
import { RecordsService } from './records.service';

/**
 * Records of any object, standard or custom. `:objectApiName` is matched
 * ignoring case. `?locale=ja|en` chooses the language of display values
 * (default: the user's language). List query: see record-query.ts.
 */
@Controller('records/:objectApiName')
export class RecordsController {
  constructor(
    private readonly records: RecordsService,
    private readonly boards: RecordBoardsService,
  ) {}

  @Get()
  list(
    @Param('objectApiName') objectApiName: string,
    @Query() query: Record<string, unknown>,
  ): Promise<RecordListResponse> {
    return this.records.list(objectApiName, query);
  }

  /** Declared before ':id' so "describe" is never read as a record id. */
  @Get('describe')
  describe(@Param('objectApiName') objectApiName: string): Promise<RecordObjectDescribe> {
    return this.records.describe(objectApiName);
  }

  /** The list as a board: view, q, sort and filters as in the list, groupBy, sumField, column + cursor. */
  @Get('kanban')
  kanban(
    @Param('objectApiName') objectApiName: string,
    @Query() query: Record<string, unknown>,
  ): Promise<KanbanResponse> {
    return this.boards.kanban(objectApiName, query);
  }

  /** The whole list as CSV (UTF-8 with BOM). Needs 「データのエクスポート」. */
  @Get('export')
  async exportCsv(
    @Param('objectApiName') objectApiName: string,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<StreamableFile> {
    const { fileName, content } = await this.boards.exportCsv(objectApiName, query);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Buffer.from(content, 'utf8'), {
      type: CSV_CONTENT_TYPE,
      disposition: contentDisposition(fileName),
    });
  }

  @Get(':id')
  get(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Query('locale') locale?: string,
  ): Promise<RecordDetail> {
    return this.records.get(objectApiName, id, locale);
  }

  /** Related lists: count + first rows of every child relationship. */
  @Get(':id/related')
  related(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Query('locale') locale?: string,
  ): Promise<RelatedListsResponse> {
    return this.records.related(objectApiName, id, locale);
  }

  /** "View All" of one related list (list query parameters: see record-query.ts). */
  @Get(':id/related/:childObject/:childField')
  relatedList(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Param('childObject') childObject: string,
    @Param('childField') childField: string,
    @Query() query: Record<string, unknown>,
  ): Promise<RelatedListPage> {
    return this.records.relatedList(objectApiName, id, childObject, childField, query);
  }

  /** What a delete would do (cascade, cleared and blocking lookups), for the confirmation dialog. */
  @Get(':id/delete-preview')
  deletePreview(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
  ): Promise<RecordDeletePreview> {
    return this.records.deletePreview(objectApiName, id);
  }

  @Post()
  create(
    @Param('objectApiName') objectApiName: string,
    @Body(new ZodValidationPipe(recordWriteSchema)) body: RecordWriteInput,
    @Query('locale') locale?: string,
  ): Promise<RecordDetail> {
    return this.records.create(objectApiName, body, locale);
  }

  @Patch(':id')
  update(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Body(new ZodValidationPipe(recordWriteSchema)) body: RecordWriteInput,
    @Query('locale') locale?: string,
  ): Promise<RecordDetail> {
    return this.records.update(objectApiName, id, body, locale);
  }

  /** 200 with what was deleted (details too) and cleared; 409 when a lookup restricts it. */
  @Delete(':id')
  remove(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
  ): Promise<RecordDeleteResult> {
    return this.records.remove(objectApiName, id);
  }
}
