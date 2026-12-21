import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../common/app-error';
import type { AuthContext, HttpRequest } from '../../common/http';
import { Public } from '../../common/public.decorator';
import { AuthGuard } from './auth.guard';
import type { SessionService } from './session.service';

class Routes {
  @Public()
  open(): void {}
  closed(): void {}
}

function contextFor(handler: keyof Routes, request: Partial<HttpRequest>): ExecutionContext {
  return {
    getHandler: () => Routes.prototype[handler],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function guardWith(resolved: AuthContext | null) {
  const sessions = {
    tokenFrom: vi.fn(() => 'token'),
    resolve: vi.fn(() => Promise.resolve(resolved)),
  };
  return { guard: new AuthGuard(new Reflector(), sessions as unknown as SessionService), sessions };
}

describe('AuthGuard', () => {
  it('lets @Public() routes through without looking at the session', async () => {
    const { guard, sessions } = guardWith(null);
    await expect(guard.canActivate(contextFor('open', { headers: {} }))).resolves.toBe(true);
    expect(sessions.resolve).not.toHaveBeenCalled();
  });

  it('rejects other routes without a valid session (401)', async () => {
    const { guard } = guardWith(null);
    const error = await guard.canActivate(contextFor('closed', { headers: {} })).catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 401, code: 'AUTH_UNAUTHENTICATED' });
  });

  it('attaches the session to request.auth', async () => {
    const auth = { sessionId: 's', tenantId: 't', userId: 'u', profileId: 'p', isAdmin: false };
    const { guard } = guardWith(auth);
    const request: Partial<HttpRequest> = { headers: {} };
    await expect(guard.canActivate(contextFor('closed', request))).resolves.toBe(true);
    expect(request.auth).toEqual(auth);
  });
});
