import { describe, expect, it } from 'vitest';
import { createUserSchema, PASSWORD_MIN_LENGTH, updateUserSchema } from './users';

const PROFILE = '01890a5d-ac96-774b-bcce-b302099a8057';
const ROLE = '01890a5d-ac96-774b-bcce-b302099a8058';

describe('createUserSchema', () => {
  const valid = {
    email: ' new.user@example.co.jp ',
    lastName: ' 山田 ',
    profileId: PROFILE,
    password: 'x'.repeat(PASSWORD_MIN_LENGTH),
  };

  it('trims text and applies defaults', () => {
    expect(createUserSchema.parse(valid)).toEqual({
      email: 'new.user@example.co.jp',
      lastName: '山田',
      firstName: null,
      profileId: PROFILE,
      roleId: null,
      locale: 'ja',
      password: valid.password,
    });
  });

  it('turns empty first name and role into null', () => {
    const parsed = createUserSchema.parse({ ...valid, firstName: '  ', roleId: '' });
    expect(parsed.firstName).toBeNull();
    expect(parsed.roleId).toBeNull();
  });

  it('keeps a role and locale when given', () => {
    const parsed = createUserSchema.parse({ ...valid, roleId: ROLE, locale: 'en' });
    expect(parsed.roleId).toBe(ROLE);
    expect(parsed.locale).toBe('en');
  });

  it.each([
    [{ email: 'bad' }, 'email'],
    [{ lastName: ' ' }, 'lastName'],
    [{ profileId: 'not-a-uuid' }, 'profileId'],
    [{ roleId: 'x' }, 'roleId'],
    [{ locale: 'my' }, 'locale'],
    [{ password: 'x'.repeat(PASSWORD_MIN_LENGTH - 1) }, 'password'],
    [{ isAdmin: true }, ''],
  ])('rejects %j', (patch, path) => {
    const result = createUserSchema.safeParse({ ...valid, ...patch });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path.join('.')).toBe(path);
  });
});

describe('updateUserSchema', () => {
  it('accepts an empty patch', () => {
    expect(updateUserSchema.parse({})).toEqual({});
  });

  it('keeps only the fields that were sent', () => {
    expect(updateUserSchema.parse({ roleId: null, firstName: '' })).toEqual({
      roleId: null,
      firstName: null,
    });
  });

  it('does not accept a password or status', () => {
    expect(updateUserSchema.safeParse({ password: 'abcdefgh' }).success).toBe(false);
    expect(updateUserSchema.safeParse({ status: 'active' }).success).toBe(false);
  });
});
