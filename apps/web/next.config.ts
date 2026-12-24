import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { apiUrl } from './lib/api-url';

// Next.js only reads .env files from apps/web; load the repository-root .env
// (shared with the API) so API_URL can be set in one place.
// (npm workspace scripts run with apps/web as the working directory.)
const rootEnvFile = resolve(process.cwd(), '../../.env');
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  /**
   * The E2E web server (Playwright, port 3100) builds into its own folder,
   * so it can run while `npm run dev` uses `.next` (see playwright.config.ts).
   */
  distDir: process.env.NEXT_DIST_DIR || '.next',
  transpilePackages: ['@novacrm/shared'],
  /**
   * Browser → /api/* → API. Same-origin requests keep the session cookie
   * first-party (it is SameSite=Lax), also when web and API are deployed on
   * different domains. Note: rewrites are resolved at build time.
   */
  rewrites() {
    return Promise.resolve([{ source: '/api/:path*', destination: `${apiUrl()}/:path*` }]);
  },
};

export default withNextIntl(nextConfig);
