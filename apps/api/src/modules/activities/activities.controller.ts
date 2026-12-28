import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  type ActivityInput,
  type ActivityListResponse,
  type ActivityRelatedObject,
  activitySchema,
  type ActivitySummary,
  type CompleteTaskInput,
  completeTaskSchema,
  type MyTasksResponse,
} from '@novacrm/shared';
import { z } from 'zod';
import { IdParamPipe } from '../../common/id-param.pipe';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ActivitiesService } from './activities.service';

/** The merged activity is validated by the service. */
const patchSchema = z.record(z.string(), z.unknown());

/** ToDos and events (Milestone 6-D). `?locale=ja|en`: language of user names. */
@Controller('activities')
export class ActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  @Get('my-tasks')
  myTasks(@Query('locale') locale?: string): Promise<MyTasksResponse> {
    return this.activities.myTasks(locale);
  }

  @Get('related-objects')
  relatedObjects(): Promise<ActivityRelatedObject[]> {
    return this.activities.relatedObjects();
  }

  @Get(':id')
  get(
    @Param('id', IdParamPipe) id: string,
    @Query('locale') locale?: string,
  ): Promise<ActivitySummary> {
    return this.activities.get(id, locale);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(activitySchema)) body: ActivityInput,
    @Query('locale') locale?: string,
  ): Promise<ActivitySummary> {
    return this.activities.create(body, locale);
  }

  @Patch(':id')
  update(
    @Param('id', IdParamPipe) id: string,
    @Body(new ZodValidationPipe(patchSchema)) body: Record<string, unknown>,
    @Query('locale') locale?: string,
  ): Promise<ActivitySummary> {
    return this.activities.update(id, body, locale);
  }

  @Put(':id/completed')
  setCompleted(
    @Param('id', IdParamPipe) id: string,
    @Body(new ZodValidationPipe(completeTaskSchema)) body: CompleteTaskInput,
    @Query('locale') locale?: string,
  ): Promise<ActivitySummary> {
    return this.activities.setCompleted(id, body.completed, locale);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', IdParamPipe) id: string): Promise<void> {
    return this.activities.remove(id);
  }
}

/** Timeline of a record. Query: section (upcoming | past), limit, cursor, locale. */
@Controller('records/:objectApiName/:id/activities')
export class RecordActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  @Get()
  list(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Query() query: Record<string, unknown>,
  ): Promise<ActivityListResponse> {
    return this.activities.ofRecord(objectApiName, id, query);
  }
}
