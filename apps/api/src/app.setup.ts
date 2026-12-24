import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Largest JSON body. The framework's default (100 KB) is less than one full
 * Long Text field (131,072 characters, 3 bytes each in Japanese) or note.
 */
export const JSON_BODY_LIMIT = '1mb';

/** Settings of the HTTP app shared by main.ts and the API tests. Call before listen(). */
export function configureApp(app: INestApplication): void {
  (app as NestExpressApplication).useBodyParser('json', { limit: JSON_BODY_LIMIT });
}
