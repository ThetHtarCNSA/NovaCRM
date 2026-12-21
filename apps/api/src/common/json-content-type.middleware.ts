import { Injectable, type NestMiddleware } from '@nestjs/common';
import { AppError } from './app-error';
import type { HttpRequest } from './http';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** True for `application/json` (with or without parameters such as charset). */
export function isJsonContentType(header: string | undefined): boolean {
  return header?.split(';')[0]?.trim().toLowerCase() === 'application/json';
}

/**
 * CSRF defence in depth (with SameSite=Lax cookies): state-changing requests
 * must be `Content-Type: application/json`. A cross-site HTML form cannot send
 * that type, and cross-site fetch() with it needs a CORS preflight, which only
 * WEB_ORIGIN passes.
 */
@Injectable()
export class JsonContentTypeMiddleware implements NestMiddleware {
  use(req: HttpRequest, _res: unknown, next: (error?: unknown) => void): void {
    if (UNSAFE_METHODS.has(req.method ?? '') && !isJsonContentType(req.headers['content-type'])) {
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE');
    }
    next();
  }
}
