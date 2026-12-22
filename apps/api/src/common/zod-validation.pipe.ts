import { type PipeTransform } from '@nestjs/common';
import { type z } from 'zod';
import { isMessageKey } from '../i18n/messages';
import { AppError, type FieldError } from './app-error';

type Issue = z.core.$ZodIssue;

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let current = input;
  for (const key of path) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return current;
}

/** Maps zod issues to language-neutral field error codes (translated by the filter). */
export function toFieldErrors(issues: readonly Issue[], input: unknown): FieldError[] {
  const errors: FieldError[] = [];
  for (const issue of issues) {
    const path = issue.path.map(String).join('.');
    // Shared schemas name their own error code in the issue's params
    // (e.g. { code: 'FIELD_API_NAME_INVALID' }).
    const ownCode = (issue as { params?: { code?: unknown } }).params?.code;
    if (isMessageKey(ownCode)) {
      errors.push({ path, code: ownCode });
      continue;
    }
    switch (issue.code) {
      case 'invalid_type':
        errors.push({
          path,
          code: valueAt(input, issue.path) === undefined ? 'FIELD_REQUIRED' : 'FIELD_INVALID_TYPE',
        });
        break;
      case 'too_small':
        errors.push({
          path,
          code:
            issue.origin === 'string' && Number(issue.minimum) === 1
              ? 'FIELD_REQUIRED'
              : 'FIELD_INVALID',
        });
        break;
      case 'too_big':
        errors.push(
          issue.origin === 'string'
            ? { path, code: 'FIELD_TOO_LONG', params: { max: Number(issue.maximum) } }
            : { path, code: 'FIELD_INVALID' },
        );
        break;
      case 'invalid_format':
        errors.push({
          path,
          code: issue.format === 'email' ? 'FIELD_INVALID_EMAIL' : 'FIELD_INVALID',
        });
        break;
      case 'unrecognized_keys':
        for (const key of issue.keys) {
          errors.push({ path: path ? `${path}.${key}` : key, code: 'FIELD_UNKNOWN' });
        }
        break;
      default:
        errors.push({ path, code: 'FIELD_INVALID' });
    }
  }
  return errors;
}

/** Validates (and transforms) a request value with a zod schema; 400 on failure. */
export class ZodValidationPipe<S extends z.ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.output<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new AppError(400, 'VALIDATION_FAILED', {}, toFieldErrors(result.error.issues, value));
    }
    return result.data;
  }
}
