import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import {
  type ProfileObjectPermissions,
  type ProfileSummary,
  type UpdateObjectPermissionsInput,
  updateObjectPermissionsSchema,
} from '@novacrm/shared';
import { IdParamPipe } from '../../common/id-param.pipe';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AdminOnly } from './admin.guard';
import { ProfilesService } from './profiles.service';

@AdminOnly()
@Controller('profiles')
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get()
  list(): Promise<ProfileSummary[]> {
    return this.profiles.list();
  }

  @Get(':id/object-permissions')
  objectPermissions(@Param('id', IdParamPipe) id: string): Promise<ProfileObjectPermissions> {
    return this.profiles.objectPermissions(id);
  }

  @Put(':id/object-permissions')
  updateObjectPermissions(
    @Param('id', IdParamPipe) id: string,
    @Body(new ZodValidationPipe(updateObjectPermissionsSchema)) body: UpdateObjectPermissionsInput,
  ): Promise<ProfileObjectPermissions> {
    return this.profiles.updateObjectPermissions(id, body);
  }
}
