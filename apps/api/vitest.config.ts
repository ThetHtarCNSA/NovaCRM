import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC is required so NestJS decorator metadata works inside tests.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Database tests run separately: npm run test:db (see vitest.db.config.ts),
    // performance checks too: npm run test:perf (vitest.perf.config.ts).
    exclude: [
      'src/**/*.db.test.ts',
      'src/**/*.perf.test.ts',
      'node_modules/**',
      'dist/**',
      'dist-e2e/**',
    ],
    environment: 'node',
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
