import type { Kysely } from 'kysely';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from './database';
import { withTenant } from './tenant-context';

describe('withTenant', () => {
  it('rejects a tenant id that is not a UUID before opening a transaction', async () => {
    const transaction = vi.fn();
    const db = { transaction } as unknown as Kysely<Database>;

    await expect(
      withTenant(db, "x'; drop table users; --", () => Promise.resolve(1)),
    ).rejects.toThrow();
    await expect(withTenant(db, '', () => Promise.resolve(1))).rejects.toThrow();
    expect(transaction).not.toHaveBeenCalled();
  });
});
