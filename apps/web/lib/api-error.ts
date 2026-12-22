/**
 * Error from an API call, as the UI shows it. The API sends every message in
 * both languages (`{ code, message: { ja, en }, details }`, see ApiErrorBody
 * in @novacrm/shared); the one for the UI locale is picked here.
 */
export interface ApiFailure {
  status: number;
  /** API error code, or "NETWORK" when the server could not be reached. */
  code: string;
  /** Message in the UI locale; null when there is none to show. */
  message: string | null;
  /** Messages by field path (e.g. "email"), first one per field. */
  fieldErrors: Record<string, string>;
  /** The error's `details` object as sent (e.g. `referencedBy` of OBJECT_IN_USE). */
  details: Record<string, unknown>;
}

/** Picks the text for the locale (Japanese by default) from `{ ja, en }`. */
function localized(value: unknown, locale: string): string | null {
  if (!value || typeof value !== 'object') return null;
  const texts = value as Record<string, unknown>;
  const text = locale === 'en' ? texts.en : texts.ja;
  return typeof text === 'string' && text ? text : null;
}

/** Reads an API error body (`{ code, message: { ja, en }, details }`) defensively. */
export function parseApiError(status: number, body: unknown, locale = 'ja'): ApiFailure {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const details =
    obj.details && typeof obj.details === 'object' ? (obj.details as Record<string, unknown>) : {};
  const fieldErrors: Record<string, string> = {};
  if (Array.isArray(details.fields)) {
    for (const e of details.fields as unknown[]) {
      if (!e || typeof e !== 'object') continue;
      const { path, message } = e as Record<string, unknown>;
      const text = localized(message, locale);
      if (typeof path === 'string' && text !== null && !(path in fieldErrors)) {
        fieldErrors[path] = text;
      }
    }
  }
  return {
    status,
    code: typeof obj.code === 'string' ? obj.code : 'UNKNOWN',
    message: localized(obj.message, locale),
    fieldErrors,
    details,
  };
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiFailure };

/**
 * Browser-side JSON call to the API through the same-origin `/api` rewrite
 * (the session cookie is sent automatically).
 */
export async function apiRequest<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  options: { body?: unknown; locale: string },
): Promise<ApiResult<T>> {
  const hasBody = method !== 'GET' && method !== 'DELETE';
  // The API refuses state-changing requests (DELETE too) without this type (CSRF defence).
  const sendsJsonType = method !== 'GET';
  try {
    const res = await fetch(`/api${path}`, {
      method,
      headers: {
        accept: 'application/json',
        'accept-language': options.locale,
        ...(sendsJsonType ? { 'content-type': 'application/json' } : {}),
      },
      body: hasBody ? JSON.stringify(options.body ?? {}) : undefined,
      credentials: 'same-origin',
    });
    // 204 No Content (DELETE) has no body.
    const body: unknown = res.status === 204 ? null : await res.json().catch(() => null);
    return res.ok
      ? { ok: true, data: body as T }
      : { ok: false, error: parseApiError(res.status, body, options.locale) };
  } catch {
    return {
      ok: false,
      error: { status: 0, code: 'NETWORK', message: null, fieldErrors: {}, details: {} },
    };
  }
}
