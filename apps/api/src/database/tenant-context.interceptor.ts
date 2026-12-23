import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  Logger,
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
 * After the commit, the callbacks registered with TenantDbService.afterCommit()
 * run (a failing callback is logged; the response is still sent).
 */
@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  private readonly logger = new Logger(TenantContextInterceptor.name);

  constructor(private readonly tenantDb: TenantDbService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const auth = context.switchToHttp().getRequest<HttpRequest>().auth;
    if (!auth) return next.handle();

    const afterCommit: (() => Promise<void>)[] = [];
    return from(
      (async () => {
        const result = await this.tenantDb.run(auth.tenantId, (trx) =>
          // next.handle() must be called inside run() so the handler sees the store.
          requestContext.run({ auth, trx, afterCommit }, () =>
            lastValueFrom(next.handle(), { defaultValue: undefined }),
          ),
        );
        for (const callback of afterCommit) {
          try {
            await callback();
          } catch (error) {
            this.logger.error('after-commit callback failed', error as Error);
          }
        }
        return result;
      })(),
    );
  }
}
