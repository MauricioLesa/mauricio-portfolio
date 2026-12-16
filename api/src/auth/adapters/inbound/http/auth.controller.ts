import { Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import { JsonLogger } from '../../../../platform/logging/logger.js';
import { CompleteSignIn } from '../../../application/complete-sign-in.js';
import { SignOut } from '../../../application/sign-out.js';
import { StartSignIn } from '../../../application/start-sign-in.js';
import type { Session } from '../../../domain/session.js';
import {
  SESSION_COOKIE,
  SIGN_IN_COOKIE,
  clearedSessionCookies,
  clearedSignInCookie,
  parseSignInCookie,
  readCookie,
  sessionCookies,
  signInCookie,
} from './auth-cookies.js';
import { Public, RequireSession } from './permission.decorators.js';
import type { GuardedRequest } from './session.guard.js';

/** Where a failed sign-in lands, with no detail (contract: callback). */
export const SIGN_IN_FAILED_URL = '/admin/signed-out?reason=signin_failed';

/** The response methods the controller uses. */
interface RedirectingResponse {
  setHeader(name: string, value: string | string[]): void;
  redirect(status: number, url: string): void;
}

/** A query value only when it was sent once, as text. */
function single(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** `/api/auth/*`: sign-in, callback, current session and sign-out (contract: Stage 2). */
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(StartSignIn) private readonly startSignIn: StartSignIn,
    @Inject(CompleteSignIn) private readonly completeSignIn: CompleteSignIn,
    @Inject(SignOut) private readonly signOut: SignOut,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {}

  @Get('login')
  @Public()
  login(@Query('returnTo') returnTo: unknown, @Res() response: RedirectingResponse): void {
    const { redirectUrl, signIn } = this.startSignIn.execute({ returnTo: single(returnTo) });
    response.setHeader('Set-Cookie', signInCookie(signIn));
    response.redirect(302, redirectUrl);
  }

  @Get('callback')
  @Public()
  async callback(
    @Query('code') code: unknown,
    @Query('state') state: unknown,
    @Req() request: GuardedRequest,
    @Res() response: RedirectingResponse,
  ): Promise<void> {
    const cookies = typeof request.headers.cookie === 'string' ? request.headers.cookie : undefined;
    const result = await this.completeSignIn.execute({
      signIn: parseSignInCookie(readCookie(cookies, SIGN_IN_COOKIE)),
      code: single(code),
      state: single(state),
      previousSessionKey: readCookie(cookies, SESSION_COOKIE),
    });
    if (!result.ok) {
      this.logger.warn('sign_in_failed', { reason: result.reason });
      response.setHeader('Set-Cookie', [clearedSignInCookie()]);
      response.redirect(302, SIGN_IN_FAILED_URL);
      return;
    }
    response.setHeader('Set-Cookie', [clearedSignInCookie(), ...sessionCookies(result.sessionKey, result.csrfToken)]);
    response.redirect(302, result.returnTo);
  }

  @Get('session')
  @RequireSession()
  session(@Req() request: GuardedRequest): { user: { email: string }; role: Session['role']; expiresAt: string } {
    const session = request.authSession!;
    return { user: { email: session.email }, role: session.role, expiresAt: session.expiresAt.toISOString() };
  }

  @Post('logout')
  @HttpCode(204)
  @RequireSession()
  async logout(@Req() request: GuardedRequest, @Res({ passthrough: true }) response: RedirectingResponse): Promise<void> {
    const cookies = typeof request.headers.cookie === 'string' ? request.headers.cookie : undefined;
    const result = await this.signOut.execute({ sessionKey: readCookie(cookies, SESSION_COOKIE)! });
    if (result.signedOut && !result.providerRevoked) this.logger.warn('provider_revoke_failed');
    response.setHeader('Set-Cookie', clearedSessionCookies());
  }
}
