/** Default API origin for local development. */
export const DEFAULT_API_URL = 'http://localhost:4000';

/**
 * Base URL of the NovaCRM API, from the API_URL env var (no trailing slash).
 * Used by the `/api/*` rewrite in next.config.ts and by server-side fetches.
 * The browser never calls it directly: it goes through `/api` (same origin),
 * so the session cookie stays first-party.
 */
export function apiUrl(env: Record<string, string | undefined> = process.env): string {
  const value = env.API_URL?.trim() || DEFAULT_API_URL;
  return value.replace(/\/+$/, '');
}
