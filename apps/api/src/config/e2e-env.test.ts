import { describe, expect, it } from 'vitest';
import { assertSafeE2eEnvironment, databaseName, e2eEnvironment } from './e2e-env';

const DEV = {
  DATABASE_URL: 'postgres://novacrm:novacrm@localhost:5432/novacrm',
  DATABASE_APP_URL: 'postgres://novacrm_app:novacrm_app@localhost:5432/novacrm',
  REDIS_URL: 'redis://localhost:6379/0',
};

describe('e2eEnvironment()', () => {
  it('derives the E2E database, Redis db 1, prefix and ports from the dev settings', () => {
    const e2e = e2eEnvironment(DEV);
    expect(databaseName(e2e.databaseUrl)).toBe('novacrm_e2e');
    expect(e2e.databaseUrl).toBe('postgres://novacrm:novacrm@localhost:5432/novacrm_e2e');
    expect(e2e.databaseAppUrl).toBe(
      'postgres://novacrm_app:novacrm_app@localhost:5432/novacrm_e2e',
    );
    expect(e2e.redisUrl).toBe('redis://localhost:6379/1');
    expect(e2e.bullmqPrefix).toBe('novacrm-e2e');
    expect([e2e.apiPort, e2e.webPort]).toEqual([4100, 3100]);
    expect(e2e.storageDir).toBe('storage-e2e');
  });

  it('uses Redis db 1 also when REDIS_URL has no database number', () => {
    expect(e2eEnvironment({ ...DEV, REDIS_URL: 'redis://localhost:6379' }).redisUrl).toBe(
      'redis://localhost:6379/1',
    );
  });

  it('prefers the explicit *_E2E variables', () => {
    const e2e = e2eEnvironment({
      ...DEV,
      DATABASE_URL_E2E: 'postgres://o:p@127.0.0.1:5433/x_e2e',
      DATABASE_APP_URL_E2E: 'postgres://a:p@127.0.0.1:5433/x_e2e',
      REDIS_URL_E2E: 'redis://127.0.0.1:6380/5',
    });
    expect(e2e.databaseUrl).toBe('postgres://o:p@127.0.0.1:5433/x_e2e');
    expect(e2e.redisUrl).toBe('redis://127.0.0.1:6380/5');
  });

  it('needs DATABASE_URL when DATABASE_URL_E2E is not set', () => {
    expect(() => e2eEnvironment({ ...DEV, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });
});

describe('assertSafeE2eEnvironment()', () => {
  const ok = e2eEnvironment(DEV);

  it('accepts a local *_e2e database', () => {
    expect(() => assertSafeE2eEnvironment(ok, DEV.DATABASE_URL)).not.toThrow();
    expect(() =>
      assertSafeE2eEnvironment({
        databaseUrl: 'postgres://o:p@127.0.0.1/a_e2e',
        databaseAppUrl: 'postgres://a:p@127.0.0.1/a_e2e',
      }),
    ).not.toThrow();
  });

  it('refuses a database whose name does not end with _e2e', () => {
    expect(() =>
      assertSafeE2eEnvironment({
        databaseUrl: 'postgres://o:p@localhost/novacrm',
        databaseAppUrl: 'postgres://a:p@localhost/novacrm',
      }),
    ).toThrow(/must end with "_e2e"/);
    expect(() =>
      assertSafeE2eEnvironment({
        databaseUrl: 'postgres://o:p@localhost/novacrm_e2e_old',
        databaseAppUrl: 'postgres://a:p@localhost/novacrm_e2e_old',
      }),
    ).toThrow(/_e2e/);
  });

  it('refuses a host other than localhost / 127.0.0.1', () => {
    expect(() =>
      assertSafeE2eEnvironment({
        databaseUrl: 'postgres://o:p@db.example.com/novacrm_e2e',
        databaseAppUrl: 'postgres://a:p@db.example.com/novacrm_e2e',
      }),
    ).toThrow(/localhost or 127.0.0.1/);
    expect(() =>
      assertSafeE2eEnvironment({
        databaseUrl: 'postgres://o:p@localhost/novacrm_e2e',
        databaseAppUrl: 'postgres://a:p@10.0.0.5/novacrm_e2e',
      }),
    ).toThrow(/DATABASE_APP_URL_E2E: host/);
  });

  it('refuses owner and app URLs that name different databases', () => {
    expect(() =>
      assertSafeE2eEnvironment({
        databaseUrl: 'postgres://o:p@localhost/a_e2e',
        databaseAppUrl: 'postgres://a:p@localhost/b_e2e',
      }),
    ).toThrow(/same database/);
  });

  it('refuses the development database', () => {
    expect(() => assertSafeE2eEnvironment(ok, 'postgres://x:y@localhost:5432/novacrm_e2e')).toThrow(
      /development database/,
    );
  });
});
