import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom, type Observable } from 'rxjs';
import type { HttpRequest } from '../common/http';
import { MANUAL_TRANSACTION_KEY } from './manual-transaction.decorator';
import { TenantDbService } from './tenant-db.service';

/**
 * Runs every authenticated request inside one database transaction whose
 * `app.tenant_id` is the session's tenant (SET LOCAL via withTenant).
 * The transaction commits when the handler succeeds and rolls back when it
 * throws. Public routes (no `request.auth`) run without a tenant context, and
 * @ManualTransaction() routes open their own with TenantDbService.runAs().
 * After the commit, the callbacks registered with TenantDbService.afterCommit()
 * run (a failing callback is logged; the response is still sent).
 */
@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const auth = context.switchToHttp().getRequest<HttpRequest>().auth;
    if (!auth || this.reflector.get<boolean>(MANUAL_TRANSACTION_KEY, context.getHandler())) {
      return next.handle();
    }
    // next.handle() must be called inside runAs() so the handler sees the store.
    return from(
      this.tenantDb.runAs(auth, () => lastValueFrom(next.handle(), { defaultValue: undefined })),
    );
  }
}
