import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { type AuthMe, type LoginInput, loginRequestSchema } from '@novacrm/shared';
import type { HttpRequest, HttpResponse } from '../../common/http';
import { Public } from '../../common/public.decorator';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';

const USER_AGENT_MAX = 512;

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  /** Email + password login. Sets the session cookie; returns the same body as /auth/me. */
  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginInput,
    @Req() req: HttpRequest,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<AuthMe> {
    const { session, me } = await this.auth.login(body, {
      ipAddress: req.ip ?? null,
      userAgent: req.headers['user-agent']?.slice(0, USER_AGENT_MAX) ?? null,
      previousToken: this.sessions.tokenFrom(req),
    });
    res.setHeader('Set-Cookie', this.sessions.setCookieHeader(session));
    res.setHeader('Cache-Control', 'no-store');
    return me;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Res({ passthrough: true }) res: HttpResponse): Promise<void> {
    await this.auth.logout();
    res.setHeader('Set-Cookie', this.sessions.clearCookieHeader());
  }

  @Get('me')
  me(@Res({ passthrough: true }) res: HttpResponse): Promise<AuthMe> {
    res.setHeader('Cache-Control', 'no-store');
    return this.auth.me();
  }
}
