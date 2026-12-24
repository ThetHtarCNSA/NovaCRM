import { Body, Controller, Delete, Get, Put } from '@nestjs/common';
import {
  type DefaultNavigation,
  type Navigation,
  type UpdateDefaultNavigationInput,
  updateDefaultNavigationSchema,
  type UpdateNavigationInput,
  updateNavigationSchema,
} from '@novacrm/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AdminOnly } from '../permissions/admin.guard';
import { NavigationService } from './navigation.service';

/** Main navigation: the caller's own tabs (any profile) and the tenant default (admins). */
@Controller('navigation')
export class NavigationController {
  constructor(private readonly navigation: NavigationService) {}

  @Get('tabs')
  mine(): Promise<Navigation> {
    return this.navigation.mine();
  }

  @Put('tabs')
  saveMine(
    @Body(new ZodValidationPipe(updateNavigationSchema)) body: UpdateNavigationInput,
  ): Promise<Navigation> {
    return this.navigation.saveMine(body);
  }

  /** Back to the tenant default. */
  @Delete('tabs')
  resetMine(): Promise<Navigation> {
    return this.navigation.resetMine();
  }

  @AdminOnly()
  @Get('default')
  tenantDefault(): Promise<DefaultNavigation> {
    return this.navigation.tenantDefault();
  }

  @AdminOnly()
  @Put('default')
  saveTenantDefault(
    @Body(new ZodValidationPipe(updateDefaultNavigationSchema)) body: UpdateDefaultNavigationInput,
  ): Promise<DefaultNavigation> {
    return this.navigation.saveTenantDefault(body);
  }
}
