import { describe, expect, it } from 'vitest';
import { loginRequestSchema, PASSWORD_MAX_LENGTH } from './auth';

describe('loginRequestSchema', () => {
  it('accepts a valid body, trims the email and defaults rememberMe to false', () => {
    expect(loginRequestSchema.parse({ email: '  a@example.co.jp ', password: 'x' })).toEqual({
      email: 'a@example.co.jp',
      password: 'x',
      rememberMe: false,
    });
  });

  it('keeps rememberMe when given', () => {
    const parsed = loginRequestSchema.parse({ email: 'a@b.jp', password: 'x', rememberMe: true });
    expect(parsed.rememberMe).toBe(true);
  });

  it.each([
    [{ password: 'x' }, 'email'],
    [{ email: '', password: 'x' }, 'email'],
    [{ email: 'not-an-email', password: 'x' }, 'email'],
    [{ email: 'a@b.jp' }, 'password'],
    [{ email: 'a@b.jp', password: '' }, 'password'],
    [{ email: 'a@b.jp', password: 'x'.repeat(PASSWORD_MAX_LENGTH + 1) }, 'password'],
    [{ email: 'a@b.jp', password: 'x', rememberMe: 'yes' }, 'rememberMe'],
  ])('rejects %j (field %s)', (body, field) => {
    const result = loginRequestSchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([field]);
  });

  it('rejects unknown keys', () => {
    expect(loginRequestSchema.safeParse({ email: 'a@b.jp', password: 'x', x: 1 }).success).toBe(
      false,
    );
  });
});
