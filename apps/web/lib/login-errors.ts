/** Keys under "LoginErrors" in messages/{ja,en}.json. */
export type LoginErrorKey =
  | 'invalidCredentials'
  | 'accountLocked'
  | 'accountLockedByAdmin'
  | 'invalidInput'
  | 'network'
  | 'unknown';

const BY_API_CODE: Record<string, LoginErrorKey> = {
  AUTH_INVALID_CREDENTIALS: 'invalidCredentials',
  AUTH_ACCOUNT_LOCKED: 'accountLocked',
  AUTH_ACCOUNT_LOCKED_BY_ADMIN: 'accountLockedByAdmin',
  VALIDATION_FAILED: 'invalidInput',
};

/** Maps an API error body (`{ code }`) from POST /auth/login to a message key. */
export function loginErrorKey(body: unknown): LoginErrorKey {
  const code =
    body && typeof body === 'object' && 'code' in body && typeof body.code === 'string'
      ? body.code
      : undefined;
  return code !== undefined && Object.hasOwn(BY_API_CODE, code) ? BY_API_CODE[code]! : 'unknown';
}
