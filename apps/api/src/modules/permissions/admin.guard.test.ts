import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { AuthContext, HttpRequest } from '../../common/http';
import { AdminGuard } from './admin.guard';

const contextFor = (auth: AuthContext | undefined) =>
  ({
    switchToHttp: () => ({ getRequest: (): Partial<HttpRequest> => ({ auth }) }),
  }) as unknown as ExecutionContext;

const auth = (isAdmin: boolean): AuthContext => ({
  sessionId: 's',
  tenantId: 't',
  userId: 'u',
  profileId: 'p',
  isAdmin,
});

describe('AdminGuard', () => {
  const guard = new AdminGuard();

  it('lets admin profiles through', () => {
    expect(guard.canActivate(contextFor(auth(true)))).toBe(true);
  });

  it('rejects other profiles with 403 AUTH_FORBIDDEN', () => {
    expect(() => guard.canActivate(contextFor(auth(false)))).toThrow(
      expect.objectContaining({ status: 403, code: 'AUTH_FORBIDDEN' }),
    );
  });

  it('rejects requests without a session with 401', () => {
    expect(() => guard.canActivate(contextFor(undefined))).toThrow(
      expect.objectContaining({ status: 401, code: 'AUTH_UNAUTHENTICATED' }),
    );
  });
});
