/**
 * Error from an API call, as the UI shows it. The API already translates
 * `message` (and field messages) using the request's Accept-Language.
 */
export interface ApiFailure {
  status: number;
  /** API error code, or "NETWORK" when the server could not be reached. */
  code: string;
  /** Translated message from the API; null when there is none to show. */
  message: string | null;
  /** Translated messages by field path (e.g. "email"), first one per field. */
  fieldErrors: Record<string, string>;
}

/** Reads an API error body (`{ code, message, errors? }`) defensively. */
export function parseApiError(status: number, body: unknown): ApiFailure {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const fieldErrors: Record<string, string> = {};
  if (Array.isArray(obj.errors)) {
    for (const e of obj.errors as unknown[]) {
      if (!e || typeof e !== 'object') continue;
      const { path, message } = e as Record<string, unknown>;
      if (typeof path === 'string' && typeof message === 'string' && !(path in fieldErrors)) {
        fieldErrors[path] = message;
      }
    }
  }
  return {
    status,
    code: typeof obj.code === 'string' ? obj.code : 'UNKNOWN',
    message: typeof obj.message === 'string' && obj.message ? obj.message : null,
    fieldErrors,
  };
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiFailure };

/**
 * Browser-side JSON call to the API through the same-origin `/api` rewrite
 * (the session cookie is sent automatically).
 */
export async function apiRequest<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  options: { body?: unknown; locale: string },
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/api${path}`, {
      method,
      headers: {
        accept: 'application/json',
        'accept-language': options.locale,
        ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
      },
      body: method === 'GET' ? undefined : JSON.stringify(options.body ?? {}),
      credentials: 'same-origin',
    });
    const body: unknown = await res.json().catch(() => null);
    return res.ok
      ? { ok: true, data: body as T }
      : { ok: false, error: parseApiError(res.status, body) };
  } catch {
    return { ok: false, error: { status: 0, code: 'NETWORK', message: null, fieldErrors: {} } };
  }
}
