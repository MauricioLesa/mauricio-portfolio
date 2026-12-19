import { Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import { z } from 'zod';
import { ZodQueryPipe } from '../../../../platform/http/zod-query.pipe.js';
import { JsonLogger } from '../../../../platform/logging/logger.js';
import { CompleteSignIn } from '../../../application/complete-sign-in.js';
import { SignOut } from '../../../application/sign-out.js';
import { RANDOM_VALUE_LENGTH, StartSignIn } from '../../../application/start-sign-in.js';
import { MAX_RETURN_TO_LENGTH, SIGNED_OUT_PATH } from '../../../domain/return-to.js';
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
import { clientLocationFromHeaders } from './client-location-headers.js';
import { Public, RequireSession } from './permission.decorators.js';
import { type GuardedRequest, header } from './session.guard.js';

/** One header value; a repeated header counts as absent. */
function singleHeader(request: GuardedRequest, name: string): string | undefined {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
}

/** Where a failed sign-in lands, with no detail (contract: callback). */
export const SIGN_IN_FAILED_URL = `${SIGNED_OUT_PATH}?reason=signin_failed`;

/** The response methods the controller uses: setting cookies and redirecting. */
interface CookieResponse {
  setHeader(name: string, value: string | string[]): void;
  redirect(status: number, url: string): void;
}

/** Characters of an OAuth code and of base64url values. */
const URL_SAFE = /^[\w-]+$/;

/** `GET /api/auth/login` query: only an optional `returnTo`, capped like `safeReturnTo` (FR-037). */
const LOGIN_QUERY = z.strictObject({ returnTo: z.string().max(MAX_RETURN_TO_LENGTH).optional() });

/** `GET /api/auth/callback` query: Cognito's `code`, and the `state` the API generated (FR-037). */
const CALLBACK_QUERY = z.strictObject({
  code: z.string().min(1).max(2048).regex(URL_SAFE),
  state: z.string().length(RANDOM_VALUE_LENGTH).regex(URL_SAFE),
});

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
  login(@Query(new ZodQueryPipe(LOGIN_QUERY)) query: z.infer<typeof LOGIN_QUERY>, @Res() response: CookieResponse): void {
    const { redirectUrl, signIn } = this.startSignIn.execute({ returnTo: query.returnTo });
    response.setHeader('Set-Cookie', signInCookie(signIn));
    response.redirect(302, redirectUrl);
  }

  @Get('callback')
  @Public()
  async callback(
    @Query() query: unknown,
    @Req() request: GuardedRequest,
    @Res() response: CookieResponse,
  ): Promise<void> {
    // Not a pipe: every callback, Cognito's `?error=...` included, ends in a redirect, never a 400.
    const parsed = CALLBACK_QUERY.safeParse(query);
    const cookies = header(request, 'cookie');
    const result = parsed.success
      ? await this.completeSignIn.execute({
          signIn: parseSignInCookie(readCookie(cookies, SIGN_IN_COOKIE)),
          code: parsed.data.code,
          state: parsed.data.state,
          previousSessionKey: readCookie(cookies, SESSION_COOKIE),
          // Stored on the session and its audit rows only; never logged (FR-056).
          location: clientLocationFromHeaders((name) => singleHeader(request, name)),
        })
      : ({ ok: false, reason: 'invalid_query' } as const);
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
  @HttpCode(200)
  @RequireSession()
  async logout(@Req() request: GuardedRequest, @Res({ passthrough: true }) response: CookieResponse): Promise<{ logoutUrl: string }> {
    const cookies = header(request, 'cookie');
    // If the store is down this throws and answers 500 without clearing the cookies: the session is still live.
    const { logoutUrl } = await this.signOut.execute({
      sessionKey: readCookie(cookies, SESSION_COOKIE)!,
      location: clientLocationFromHeaders((name) => singleHeader(request, name)),
    });
    response.setHeader('Set-Cookie', clearedSessionCookies());
    // The page sends the browser here, which also ends Cognito's own sign-in session (FR-025).
    return { logoutUrl };
  }
}
