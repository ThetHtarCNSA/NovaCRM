import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ApiExceptionFilter } from './common/api-exception.filter';
import { JsonContentTypeMiddleware } from './common/json-content-type.middleware';
import { DatabaseModule } from './database/database.module';
import { TenantContextInterceptor } from './database/tenant-context.interceptor';
import { HealthModule } from './health/health.module';
import { ActivitiesModule } from './modules/activities/activities.module';
import { AuthGuard } from './modules/auth/auth.guard';
import { AuthModule } from './modules/auth/auth.module';
import { DashboardsModule } from './modules/dashboards/dashboards.module';
import { MetadataModule } from './modules/metadata/metadata.module';
import { NavigationModule } from './modules/navigation/navigation.module';
import { PermissionsModule } from './modules/permissions/permissions.module';
import { RecordsModule } from './modules/records/records.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SearchModule } from './modules/search/search.module';
import { TenantSettingsModule } from './modules/tenants/tenant-settings.module';
import { UsersModule } from './modules/users/users.module';
import { StorageModule } from './storage/storage.module';

@Module({
  imports: [
    DatabaseModule,
    StorageModule,
    HealthModule,
    AuthModule,
    PermissionsModule,
    UsersModule,
    MetadataModule,
    RecordsModule,
    NavigationModule,
    SearchModule,
    ActivitiesModule,
    TenantSettingsModule,
    ReportsModule,
    DashboardsModule,
  ],
  providers: [
    // Order matters: the guard authenticates first, then the interceptor
    // opens the request's tenant transaction from request.auth.
    { provide: APP_GUARD, useExisting: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: TenantContextInterceptor },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(JsonContentTypeMiddleware).forRoutes('{*path}');
  }
}
