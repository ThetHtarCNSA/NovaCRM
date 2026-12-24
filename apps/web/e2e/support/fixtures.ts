import { type APIRequestContext, test as base } from '@playwright/test';

/**
 * Shared Playwright fixtures. Import `test` and `expect` from here instead of
 * '@playwright/test' in specs that create data.
 *
 * `cleanup`: register what a test creates right after (or before) creating it;
 * it is deleted after the test (also when the test fails), newest first, with
 * an admin session of its own. So tests never depend on each other's data and
 * a failed test leaves nothing behind. Missing items (404) are fine: a test
 * may already have deleted them itself.
 */
export { expect } from '@playwright/test';

/** Seeded by `db:seed` (E2E database only). */
export const ADMIN = { email: 'admin@example.co.jp', password: 'demo1234' };

/** State-changing API calls need the JSON content type (CSRF defence). */
const JSON_HEADERS = { 'content-type': 'application/json' };

type Step = { method: 'DELETE' | 'PATCH' | 'PUT'; path: string; data?: unknown };

export class Cleanup {
  private readonly steps: Step[] = [];

  /** Deletes `DELETE /api<path>` after the test (e.g. `/records/Account/<id>`). */
  delete(path: string): void {
    this.steps.push({ method: 'DELETE', path });
  }

  /** Sends `PATCH` (or `PUT`) `/api<path>` after the test: restores seeded values a test changes. */
  restore(path: string, data: unknown, method: 'PATCH' | 'PUT' = 'PATCH'): void {
    this.steps.push({ method, path, data });
  }

  /** A custom object (cascade: its fields, records, layouts and permissions). */
  object(apiName: string): void {
    this.delete(`/metadata/objects/${apiName}`);
  }

  /** A custom field of an object that is not deleted by the test itself. */
  field(objectApiName: string, fieldApiName: string): void {
    this.delete(`/metadata/objects/${objectApiName}/fields/${fieldApiName}`);
  }

  /** A record (soft delete, cascades to master-detail details). */
  record(objectApiName: string, id: string): void {
    this.delete(`/records/${objectApiName}/${id}`);
  }

  /** Runs the steps newest first; throws once at the end if any failed. */
  async run(request: APIRequestContext): Promise<void> {
    if (this.steps.length === 0) return;
    const login = await request.post('/api/auth/login', { headers: JSON_HEADERS, data: ADMIN });
    if (!login.ok()) throw new Error(`cleanup: admin login failed (${login.status()})`);
    const failures: string[] = [];
    for (const { method, path, data } of [...this.steps].reverse()) {
      const res = await request.fetch(`/api${path}`, { method, headers: JSON_HEADERS, data });
      if (!res.ok() && !(method === 'DELETE' && res.status() === 404)) {
        failures.push(`${method} ${path} → ${res.status()} ${await res.text()}`);
      }
    }
    if (failures.length > 0) throw new Error(`cleanup failed:\n${failures.join('\n')}`);
  }
}

export const test = base.extend<{ cleanup: Cleanup }>({
  cleanup: async ({ playwright, baseURL }, provide) => {
    const cleanup = new Cleanup();
    await provide(cleanup);
    const request = await playwright.request.newContext({ baseURL });
    try {
      await cleanup.run(request);
    } finally {
      await request.dispose();
    }
  },
});
