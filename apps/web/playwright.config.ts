import { defineConfig, devices } from '@playwright/test';

const WEB_PORT = 3000;
const API_HEALTH_URL = 'http://localhost:4000/health';
const isCI = !!process.env.CI;

/**
 * E2E tests need PostgreSQL + Redis running and the demo data seeded:
 *   docker compose up -d; npm run db:migrate; npm run db:seed
 * Playwright starts the API and the web app (or reuses running dev servers).
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'on-first-retry',
    timezoneId: 'Asia/Tokyo',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'api',
      command: isCI ? 'npm run start' : 'npm run dev',
      cwd: '../api',
      url: API_HEALTH_URL,
      reuseExistingServer: !isCI,
      timeout: 120_000,
    },
    {
      name: 'web',
      command: isCI ? 'npm run start' : 'npm run dev',
      url: `http://localhost:${WEB_PORT}/ja/login`,
      reuseExistingServer: !isCI,
      timeout: 120_000,
    },
  ],
});
