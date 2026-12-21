import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  type CreateUserInput,
  createUserSchema,
  type RoleSummary,
  type UpdateUserInput,
  updateUserSchema,
  type UserSummary,
} from '@novacrm/shared';
import { IdParamPipe } from '../../common/id-param.pipe';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AdminOnly } from '../permissions/admin.guard';
import { UsersService } from './users.service';

@AdminOnly()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(): Promise<UserSummary[]> {
    return this.users.list();
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(createUserSchema)) body: CreateUserInput,
  ): Promise<UserSummary> {
    return this.users.create(body);
  }

  @Patch(':id')
  update(
    @Param('id', IdParamPipe) id: string,
    @Body(new ZodValidationPipe(updateUserSchema)) body: UpdateUserInput,
  ): Promise<UserSummary> {
    return this.users.update(id, body);
  }

  @Post(':id/activate')
  @HttpCode(200)
  activate(@Param('id', IdParamPipe) id: string): Promise<UserSummary> {
    return this.users.activate(id);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  deactivate(@Param('id', IdParamPipe) id: string): Promise<UserSummary> {
    return this.users.deactivate(id);
  }
}

@AdminOnly()
@Controller('roles')
export class RolesController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(): Promise<RoleSummary[]> {
    return this.users.roles();
  }
}
