import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { from, lastValueFrom, type Observable } from 'rxjs';
import type { HttpRequest } from '../common/http';
import { requestContext } from './request-context';
import { TenantDbService } from './tenant-db.service';

/**
 * Runs every authenticated request inside one database transaction whose
 * `app.tenant_id` is the session's tenant (SET LOCAL via withTenant).
 * The transaction commits when the handler succeeds and rolls back when it
 * throws. Public routes (no `request.auth`) run without a tenant context.
 */
@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  constructor(private readonly tenantDb: TenantDbService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const auth = context.switchToHttp().getRequest<HttpRequest>().auth;
    if (!auth) return next.handle();

    return from(
      this.tenantDb.run(auth.tenantId, (trx) =>
        // next.handle() must be called inside run() so the handler sees the store.
        requestContext.run({ auth, trx }, () =>
          lastValueFrom(next.handle(), { defaultValue: undefined }),
        ),
      ),
    );
  }
}
