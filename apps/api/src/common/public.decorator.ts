import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'novacrm:isPublic';

/**
 * Marks a route (or controller) as reachable without a session.
 * Every other route requires one (global AuthGuard). Use sparingly:
 * today only POST /auth/login and GET /health are public.
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);
