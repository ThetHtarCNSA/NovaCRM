import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import {
  type LastListViewInput,
  lastListViewSchema,
  type ListView,
  type ListViewInput,
  listViewSchema,
  type ListViewsResponse,
  type RenameListViewInput,
  renameListViewSchema,
} from '@novacrm/shared';
import { IdParamPipe } from '../../common/id-param.pipe';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ListViewsService } from './list-views.service';

/** Registered before RecordsController, so "list-views" is never read as a record id. */
@Controller('records/:objectApiName/list-views')
export class ListViewsController {
  constructor(private readonly listViews: ListViewsService) {}

  @Get()
  list(@Param('objectApiName') objectApiName: string): Promise<ListViewsResponse> {
    return this.listViews.list(objectApiName);
  }

  @Post()
  create(
    @Param('objectApiName') objectApiName: string,
    @Body(new ZodValidationPipe(listViewSchema)) body: ListViewInput,
  ): Promise<ListView> {
    return this.listViews.create(objectApiName, body);
  }

  @Put('last')
  @HttpCode(204)
  setLast(
    @Param('objectApiName') objectApiName: string,
    @Body(new ZodValidationPipe(lastListViewSchema)) body: LastListViewInput,
  ): Promise<void> {
    return this.listViews.setLast(objectApiName, body);
  }

  @Put(':id')
  update(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Body(new ZodValidationPipe(listViewSchema)) body: ListViewInput,
  ): Promise<ListView> {
    return this.listViews.update(objectApiName, id, body);
  }

  @Patch(':id')
  rename(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Body(new ZodValidationPipe(renameListViewSchema)) body: RenameListViewInput,
  ): Promise<ListView> {
    return this.listViews.rename(objectApiName, id, body.name);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
  ): Promise<void> {
    return this.listViews.remove(objectApiName, id);
  }
}
