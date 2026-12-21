import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import { AppError } from '../../common/app-error';
import type { HttpRequest } from '../../common/http';

/**
 * Allows the request only when the caller's profile is an admin profile
 * (`profiles.is_admin`). Runs after the global AuthGuard, which has already
 * set `request.auth` from the session (profile included).
 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const auth = context.switchToHttp().getRequest<HttpRequest>().auth;
    if (!auth) throw new AppError(401, 'AUTH_UNAUTHENTICATED');
    if (!auth.isAdmin) throw new AppError(403, 'AUTH_FORBIDDEN');
    return true;
  }
}

/** Marks a controller or route as admin-only (Setup APIs): others get 403. */
export const AdminOnly = (): MethodDecorator & ClassDecorator =>
  applyDecorators(UseGuards(AdminGuard));
