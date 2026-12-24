import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
// Shared with `db:e2e:reset` (pure module, no API dependencies).
import { e2eEnvironment } from '../api/src/config/e2e-env';

const rootEnvFile = resolve(__dirname, '../../.env');
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const isCI = !!process.env.CI;
const e2e = e2eEnvironment(process.env);
const WEB_URL = `http://localhost:${e2e.webPort}`;
const API_URL = `http://localhost:${e2e.apiPort}`;

/**
 * E2E tests run against their own database (DATABASE_URL_E2E, default
 * `novacrm_e2e`), Redis database (/1) and servers: API :4100, web :3100.
 * They never use the development servers (:3000 / :4000) or database.
 *
 *   docker compose up -d
 *   npm run test:e2e      # resets + migrates + seeds the E2E database, then runs Playwright
 *
 * `npx playwright test` alone (in apps/web) skips the reset: run
 * `npm run db:e2e:reset` first when the E2E database is missing or dirty.
 * The servers are always started here (never reused): stop a leftover E2E
 * server if Playwright reports that port 3100 / 4100 is in use.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // Locally the tests share one `next dev` server, which compiles and renders
  // on demand: more than 4 browsers at once make it slower, not faster
  // (tests time out). CI keeps Playwright's default.
  workers: isCI ? undefined : 4,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? 'github' : 'list',
  use: {
    baseURL: WEB_URL,
    trace: 'on-first-retry',
    timezoneId: 'Asia/Tokyo',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'api',
      // Builds into dist-e2e/, so a running `npm run dev` (nest --watch → dist/) is not disturbed.
      command: 'npm run start:e2e',
      cwd: '../api',
      url: `${API_URL}/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      // Set variables win over the root .env (process.loadEnvFile never overrides).
      env: {
        API_PORT: String(e2e.apiPort),
        WEB_ORIGIN: WEB_URL,
        DATABASE_URL: e2e.databaseUrl,
        DATABASE_APP_URL: e2e.databaseAppUrl,
        REDIS_URL: e2e.redisUrl,
        BULLMQ_PREFIX: e2e.bullmqPrefix,
        STORAGE_DIR: e2e.storageDir,
      },
    },
    {
      name: 'web',
      // Own build folder (.next-e2e), so `npm run dev` (.next) can keep running.
      // CI builds first: the /api rewrite to API_URL is fixed at build time.
      command: isCI
        ? `npx next build && npx next start --port ${e2e.webPort}`
        : `npx next dev --port ${e2e.webPort}`,
      url: `${WEB_URL}/ja/login`,
      reuseExistingServer: false,
      timeout: isCI ? 300_000 : 180_000,
      env: { API_URL, NEXT_DIST_DIR: '.next-e2e' },
    },
  ],
});
