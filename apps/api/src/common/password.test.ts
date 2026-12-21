import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password';

describe('password', () => {
  it('hashes with argon2id and a random salt', async () => {
    const a = await hashPassword('demo1234');
    const b = await hashPassword('demo1234');
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(a).not.toBe(b);
  });

  it('verifies the correct password only', async () => {
    const h = await hashPassword('demo1234');
    await expect(verifyPassword(h, 'demo1234')).resolves.toBe(true);
    await expect(verifyPassword(h, 'demo12345')).resolves.toBe(false);
  });

  it('returns false for a malformed hash', async () => {
    await expect(verifyPassword('not-a-hash', 'demo1234')).resolves.toBe(false);
  });
});
