import type { LocalizedText } from './field-types';

/**
 * The one JSON shape of every API error response:
 *
 *   { "code": "VALIDATION_FAILED",
 *     "message": { "ja": "入力内容に誤りがあります。", "en": "Some fields are invalid." },
 *     "details": { "fields": [ { "path": "apiName", "code": "...", "message": { ja, en } } ] } }
 *
 * - `code` is a stable error code clients may map to their own text.
 * - `message` is always given in both product languages.
 * - `details` is null when there is nothing more to say; otherwise an object.
 *   `details.fields` lists invalid input fields; other keys depend on the code
 *   (e.g. `settings` for OBJECT_STANDARD_SETTING_NOT_EDITABLE,
 *   `referencedBy` for OBJECT_IN_USE).
 * The HTTP status code is the response status.
 */
export interface ApiErrorBody {
  code: string;
  message: LocalizedText;
  details: ApiErrorDetails | null;
}

export interface ApiErrorDetails {
  fields?: ApiFieldError[];
  [key: string]: unknown;
}

export interface ApiFieldError {
  /** Dotted path of the input field, e.g. "apiName". */
  path: string;
  code: string;
  message: LocalizedText;
}
