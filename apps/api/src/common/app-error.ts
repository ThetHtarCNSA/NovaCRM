import type { MessageKey, MessageParams } from '../i18n/messages';

/** One invalid field in a VALIDATION_FAILED response. */
export interface FieldError {
  /** Dotted path of the field, e.g. "email". */
  path: string;
  code: MessageKey;
  params?: MessageParams;
}

/**
 * An error the client should see. The exception filter turns it into
 * `{ statusCode, code, message, errors? }` with the message in the
 * request's language (see i18n/messages.ts).
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: MessageKey,
    readonly params: MessageParams = {},
    readonly fieldErrors: FieldError[] = [],
  ) {
    super(code);
    this.name = 'AppError';
  }
}
