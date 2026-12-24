import { z } from 'zod';
import { AppError, type FieldError } from './app-error';

/**
 * `?limit=` and `?cursor=` of simple newest-first lists whose cursor is the
 * last row's sort key (history, notes, attachments). `key` validates the
 * decoded cursor, so it can be cast in SQL. 400 VALIDATION_FAILED otherwise.
 */
export function parsePaging(
  query: Record<string, unknown>,
  limits: { defaultPageSize: number; maxPageSize: number },
  key: z.ZodType<string>,
): { limit: number; after: string | null } {
  const errors: FieldError[] = [];
  let limit = limits.defaultPageSize;
  if (query.limit !== undefined) {
    limit = typeof query.limit === 'string' && /^\d{1,6}$/.test(query.limit) ? +query.limit : 0;
    if (limit < 1 || limit > limits.maxPageSize) {
      errors.push({ path: 'limit', code: 'FIELD_INVALID' });
    }
  }
  let after: string | null = null;
  if (query.cursor !== undefined) {
    const parsed = key.safeParse(
      typeof query.cursor === 'string'
        ? Buffer.from(query.cursor, 'base64url').toString('utf8')
        : undefined,
    );
    if (parsed.success) after = parsed.data;
    else errors.push({ path: 'cursor', code: 'FIELD_INVALID_CURSOR' });
  }
  if (errors.length > 0) throw new AppError(400, 'VALIDATION_FAILED', {}, errors);
  return { limit, after };
}

/** Splits limit + 1 rows into the page and its next cursor. */
export function pageOf<T>(
  rows: T[],
  limit: number,
  key: (row: T) => string,
): { page: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    page,
    nextCursor:
      rows.length > limit && last ? Buffer.from(key(last), 'utf8').toString('base64url') : null,
  };
}
