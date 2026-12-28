import { ATTACHMENT_FORM_FIELD, UPLOAD_HEADER } from '@novacrm/shared';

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
  return send<T>(
    path,
    {
      method,
      headers: sendsJsonType ? { 'content-type': 'application/json' } : {},
      body: hasBody ? JSON.stringify(options.body ?? {}) : undefined,
    },
    options.locale,
  );
}

/** Browser-side upload of one file (multipart; the only requests that are not JSON). */
export function apiUpload<T>(path: string, file: File, locale: string): Promise<ApiResult<T>> {
  const body = new FormData();
  body.append(ATTACHMENT_FORM_FIELD, file, file.name);
  // The browser sets the multipart content type (with its boundary) itself.
  return send<T>(path, { method: 'POST', headers: { [UPLOAD_HEADER]: '1' }, body }, locale);
}

async function send<T>(
  path: string,
  init: { method: string; headers: Record<string, string>; body?: BodyInit },
  locale: string,
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/api${path}`, {
      method: init.method,
      headers: { accept: 'application/json', 'accept-language': locale, ...init.headers },
      body: init.body,
      credentials: 'same-origin',
    });
    // 204 No Content (DELETE) has no body.
    const body: unknown = res.status === 204 ? null : await res.json().catch(() => null);
    return res.ok
      ? { ok: true, data: body as T }
      : { ok: false, error: parseApiError(res.status, body, locale) };
  } catch {
    return {
      ok: false,
      error: { status: 0, code: 'NETWORK', message: null, fieldErrors: {}, details: {} },
    };
  }
}

/** The file name of a Content-Disposition header (filename*=UTF-8''…), or null. */
export function downloadFileName(header: string | null): string | null {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header ?? '')?.[1];
  if (!encoded) return null;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

/**
 * Downloads a file the API makes. A plain link would save the JSON of an error
 * as the file: here the error is returned instead (null = downloaded).
 */
export async function apiDownload(
  path: string,
  fallbackName: string,
  locale: string,
): Promise<ApiFailure | null> {
  try {
    const res = await fetch(`/api${path}`, {
      headers: { 'accept-language': locale },
      credentials: 'same-origin',
    });
    if (!res.ok) return parseApiError(res.status, await res.json().catch(() => null), locale);
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = downloadFileName(res.headers.get('content-disposition')) ?? fallbackName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return null;
  } catch {
    return { status: 0, code: 'NETWORK', message: null, fieldErrors: {}, details: {} };
  }
}
