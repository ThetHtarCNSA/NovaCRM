import { tmpdir } from 'node:os';
import { join } from 'node:path';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Database integration tests (*.db.test.ts). Need PostgreSQL running:
//   docker compose up -d
// Migrations are applied automatically by the global setup.
export default defineConfig({
  test: {
    include: ['src/**/*.db.test.ts'],
    environment: 'node',
    globalSetup: ['./src/test/db-global-setup.ts'],
    fileParallelism: false,
    // Own job queues: a running dev API (same Redis) never takes the tests' jobs.
    // Attachment files go to a temporary folder, never into ./storage.
    env: {
      BULLMQ_PREFIX: 'novacrm-test',
      STORAGE_DIR: join(tmpdir(), 'novacrm-test-storage'),
    },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
