import { Injectable, type NestMiddleware } from '@nestjs/common';
import { UPLOAD_HEADER } from '@novacrm/shared';
import { AppError } from './app-error';
import type { HttpRequest } from './http';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** True for `application/json` (with or without parameters such as charset). */
export function isJsonContentType(header: string | undefined): boolean {
  return header?.split(';')[0]?.trim().toLowerCase() === 'application/json';
}

/** The only route that takes multipart/form-data: POST /records/:object/:id/attachments. */
const UPLOAD_PATH = /^\/records\/[^/]+\/[^/]+\/attachments\/?$/i;

function isUpload(req: HttpRequest): boolean {
  const path = (req.originalUrl ?? req.url ?? '').split('?')[0]!;
  const type = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  return req.method === 'POST' && type === 'multipart/form-data' && UPLOAD_PATH.test(path);
}

/**
 * CSRF defence in depth (with SameSite=Lax cookies): state-changing requests
 * must be `Content-Type: application/json`. A cross-site HTML form cannot send
 * that type, and cross-site fetch() with it needs a CORS preflight, which only
 * WEB_ORIGIN passes.
 * File uploads are multipart, which a cross-site form can send, so they must
 * carry the header X-NovaCRM-Upload: 1 (a form cannot; fetch() needs the same
 * preflight).
 */
@Injectable()
export class JsonContentTypeMiddleware implements NestMiddleware {
  use(req: HttpRequest, _res: unknown, next: (error?: unknown) => void): void {
    if (isUpload(req)) {
      if (req.headers[UPLOAD_HEADER] !== '1') throw new AppError(403, 'UPLOAD_HEADER_REQUIRED');
      return next();
    }
    if (UNSAFE_METHODS.has(req.method ?? '') && !isJsonContentType(req.headers['content-type'])) {
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE');
    }
    next();
  }
}
