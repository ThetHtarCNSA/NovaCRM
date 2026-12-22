import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  type CreateObjectInput,
  createObjectSchema,
  type ObjectDetail,
  type ObjectSummary,
  type UpdateObjectInput,
  updateObjectSchema,
} from '@novacrm/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AdminOnly } from '../permissions/admin.guard';
import { ObjectsService } from './objects.service';

/**
 * Setup > Object Manager. `:apiName` is matched ignoring case
 * ("invoice__c" finds "Invoice__c").
 */
@AdminOnly()
@Controller('metadata/objects')
export class ObjectsController {
  constructor(private readonly objects: ObjectsService) {}

  @Get()
  list(): Promise<ObjectSummary[]> {
    return this.objects.list();
  }

  @Get(':apiName')
  get(@Param('apiName') apiName: string): Promise<ObjectDetail> {
    return this.objects.get(apiName);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(createObjectSchema)) body: CreateObjectInput,
  ): Promise<ObjectDetail> {
    return this.objects.create(body);
  }

  @Patch(':apiName')
  update(
    @Param('apiName') apiName: string,
    @Body(new ZodValidationPipe(updateObjectSchema)) body: UpdateObjectInput,
  ): Promise<ObjectDetail> {
    return this.objects.update(apiName, body);
  }

  @Delete(':apiName')
  @HttpCode(204)
  remove(@Param('apiName') apiName: string): Promise<void> {
    return this.objects.remove(apiName);
  }
}
