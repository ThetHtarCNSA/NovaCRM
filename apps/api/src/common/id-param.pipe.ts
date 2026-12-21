import type { PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from './app-error';

const uuid = z.uuid();

/**
 * Validates an `:id` route parameter. A malformed id cannot name an existing
 * row, so it gets the same 404 as an unknown id (and never reaches SQL).
 */
export class IdParamPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    const result = uuid.safeParse(value);
    if (!result.success) throw new AppError(404, 'NOT_FOUND');
    return result.data;
  }
}
