import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Performance checks (*.perf.test.ts): npm run test:perf. Need PostgreSQL and
// Redis running (docker compose up -d); migrations are applied by the global
// setup. On CI (CI=true) the time limits are 3 times as long.
export default defineConfig({
  test: {
    include: ['src/**/*.perf.test.ts'],
    environment: 'node',
    globalSetup: ['./src/test/db-global-setup.ts'],
    fileParallelism: false,
    testTimeout: 180_000,
    // Show the measured times (console.log) of passing tests too.
    silent: false,
    reporters: ['verbose'],
    hookTimeout: 180_000,
    // Own job queues: a running dev API (same Redis) never takes the tests' jobs.
    env: { BULLMQ_PREFIX: 'novacrm-perf' },
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
