import type { LocalizedText } from '@novacrm/shared';
import type { MessageKey, MessageParams } from '../i18n/messages';

/** One invalid field in `details.fields` of an error response. */
export interface FieldError {
  /** Dotted path of the field, e.g. "email". */
  path: string;
  code: MessageKey;
  params?: MessageParams;
  /**
   * A more precise message than the code's catalog text, already in both
   * languages (e.g. the formula engine's "3文字目: …" for FIELD_FORMULA_*).
   */
  message?: LocalizedText;
}

/**
 * An error the client should see. The exception filter turns it into the one
 * error shape of the API (ApiErrorBody in @novacrm/shared):
 * `{ code, message: { ja, en }, details }`.
 * `details` holds the field errors (as `fields`) and any extra JSON data
 * given here (e.g. the settings that may not be changed).
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: MessageKey,
    readonly params: MessageParams = {},
    readonly fieldErrors: FieldError[] = [],
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'AppError';
  }
}
