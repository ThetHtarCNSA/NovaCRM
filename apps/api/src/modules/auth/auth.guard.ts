import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../../common/app-error';
import type { HttpRequest } from '../../common/http';
import { IS_PUBLIC_KEY } from '../../common/public.decorator';
import { SessionService } from './session.service';

/**
 * Global guard: every route needs a valid session cookie unless it is marked
 * @Public(). On success it sets `request.auth`, from which
 * TenantContextInterceptor sets app.tenant_id for the whole request.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<HttpRequest>();
    const auth = await this.sessions.resolve(this.sessions.tokenFrom(request));
    if (!auth) throw new AppError(401, 'AUTH_UNAUTHENTICATED');
    request.auth = auth;
    return true;
  }
}
