import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  type RecordDetail,
  type RecordListResponse,
  type RecordObjectDescribe,
  type RecordWriteInput,
  recordWriteSchema,
} from '@novacrm/shared';
import { IdParamPipe } from '../../common/id-param.pipe';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { RecordsService } from './records.service';

/**
 * Records of any object, standard or custom. `:objectApiName` is matched
 * ignoring case. `?locale=ja|en` chooses the language of display values
 * (default: the user's language). List query: see record-query.ts.
 */
@Controller('records/:objectApiName')
export class RecordsController {
  constructor(private readonly records: RecordsService) {}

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

  @Get(':id')
  get(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Query('locale') locale?: string,
  ): Promise<RecordDetail> {
    return this.records.get(objectApiName, id, locale);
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

  @Delete(':id')
  @HttpCode(204)
  remove(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
  ): Promise<void> {
    return this.records.remove(objectApiName, id);
  }
}
