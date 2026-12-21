import { type NextRequest, NextResponse } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import { isPublicPath, loginPathFor, SESSION_COOKIE_NAMES } from './lib/auth-paths';
import { routing } from './i18n/routing';

const handleI18n = createMiddleware(routing);

const LOCALE_PATH = new RegExp(`^/(${routing.locales.join('|')})(/.*)?$`);

/**
 * 1. Fast auth gate: a protected page without a session cookie redirects to
 *    /{locale}/login?next=… . (The (app) layout still checks the session with
 *    the API, so an expired or forged cookie is caught there.)
 * 2. next-intl locale routing for everything else ("/" → "/ja", …).
 */
export default function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const match = LOCALE_PATH.exec(pathname);
  if (match) {
    const locale = match[1];
    const path = match[2] ?? '/';
    const hasSession = SESSION_COOKIE_NAMES.some((name) => request.cookies.has(name));
    if (!hasSession && !isPublicPath(path)) {
      const url = new URL(`/${locale}${loginPathFor(path + search)}`, request.url);
      return NextResponse.redirect(url);
    }
  }
  return handleI18n(request);
}

export const config = {
  // Match all paths except API routes, Next.js internals and static files.
  matcher: '/((?!api|_next|_vercel|.*\\..*).*)',
};
