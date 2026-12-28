import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import {
  type CreateFieldInput,
  createFieldSchema,
  type FieldDetail,
  type FieldListViewUsage,
  type PageLayoutSummary,
  type UpdateFieldInput,
  updateFieldSchema,
  type UpdateLayoutInput,
  updateLayoutSchema,
} from '@novacrm/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AdminOnly } from '../permissions/admin.guard';
import { FieldsService } from './fields.service';

/**
 * Setup > Object Manager > Fields & Relationships and Page Layout.
 * `:apiName` and `:fieldApiName` are matched ignoring case.
 */
@AdminOnly()
@Controller('metadata/objects/:apiName')
export class FieldsController {
  constructor(private readonly fields: FieldsService) {}

  @Get('fields/:fieldApiName')
  get(
    @Param('apiName') apiName: string,
    @Param('fieldApiName') fieldApiName: string,
  ): Promise<FieldDetail> {
    return this.fields.get(apiName, fieldApiName);
  }

  /** List views that use the field (columns, filters, order, Kanban): shown before a delete. */
  @Get('fields/:fieldApiName/list-views')
  listViews(
    @Param('apiName') apiName: string,
    @Param('fieldApiName') fieldApiName: string,
  ): Promise<FieldListViewUsage[]> {
    return this.fields.listViewUsage(apiName, fieldApiName);
  }

  @Post('fields')
  create(
    @Param('apiName') apiName: string,
    @Body(new ZodValidationPipe(createFieldSchema)) body: CreateFieldInput,
  ): Promise<FieldDetail> {
    return this.fields.create(apiName, body);
  }

  @Patch('fields/:fieldApiName')
  update(
    @Param('apiName') apiName: string,
    @Param('fieldApiName') fieldApiName: string,
    @Body(new ZodValidationPipe(updateFieldSchema)) body: UpdateFieldInput,
  ): Promise<FieldDetail> {
    return this.fields.update(apiName, fieldApiName, body);
  }

  @Delete('fields/:fieldApiName')
  @HttpCode(204)
  remove(
    @Param('apiName') apiName: string,
    @Param('fieldApiName') fieldApiName: string,
  ): Promise<void> {
    return this.fields.remove(apiName, fieldApiName);
  }

  /** Recalculates every master of a roll-up summary field in the background (202). */
  @Post('fields/:fieldApiName/recalculate')
  @HttpCode(202)
  recalculate(
    @Param('apiName') apiName: string,
    @Param('fieldApiName') fieldApiName: string,
  ): Promise<FieldDetail> {
    return this.fields.recalculate(apiName, fieldApiName);
  }

  @Put('layout')
  updateLayout(
    @Param('apiName') apiName: string,
    @Body(new ZodValidationPipe(updateLayoutSchema)) body: UpdateLayoutInput,
  ): Promise<PageLayoutSummary> {
    return this.fields.updateLayout(apiName, body);
  }
}
