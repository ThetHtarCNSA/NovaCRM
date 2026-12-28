import { Body, Controller, Get, Put } from '@nestjs/common';
import { type TenantSettings, tenantSettingsSchema } from '@novacrm/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { TenantDbService } from '../../database/tenant-db.service';
import { AdminOnly } from '../permissions/admin.guard';
import { loadDateContext } from './date-context';

/** Settings of the whole tenant (the navigation switch is in NavigationController). */
@Controller('tenant-settings')
export class TenantSettingsController {
  constructor(private readonly tenantDb: TenantDbService) {}

  @Get()
  async get(): Promise<TenantSettings> {
    const { fiscalYearStartMonth } = await loadDateContext(this.tenantDb.trx());
    return { fiscalYearStartMonth };
  }

  @AdminOnly()
  @Put()
  async save(
    @Body(new ZodValidationPipe(tenantSettingsSchema)) body: TenantSettings,
  ): Promise<TenantSettings> {
    const values = { fiscal_year_start_month: body.fiscalYearStartMonth };
    await this.tenantDb
      .trx()
      .insertInto('tenant_settings')
      .values({ tenant_id: this.tenantDb.auth().tenantId, ...values })
      .onConflict((oc) => oc.column('tenant_id').doUpdateSet(values))
      .execute();
    return this.get();
  }
}
