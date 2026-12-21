import { type CanActivate, type ExecutionContext, HttpException, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { APP_CONFIG, type AppConfig } from '../../../../config/config.js';
import { JsonLogger } from '../../../../platform/logging/logger.js';
import { AuthenticateRequest } from '../../../application/authenticate-request.js';
import { checkCredential, classifyCredential, routeGroupFor } from '../../../domain/credential-kind.js';
import type { Session } from '../../../domain/session.js';
import { SESSION_COOKIE, readCookie } from './auth-cookies.js';
import { csrfTokenMatches, isAllowedOrigin, isStateChanging } from './csrf.js';
import { ROUTE_ACCESS, type RouteAccess } from './permission.decorators.js';

/** The parts of an HTTP request the guard reads, plus the session it attaches. */
export interface GuardedRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  authSession?: Session;
}

/** Bearer scheme in `Authorization`, case-insensitive as RFC 9110 allows. */
const BEARER = /^bearer\s+\S/i;

/** An error answered as `{ "error": code }` by the error filter. */
function refuse(status: number, code: string): HttpException {
  return new HttpException({ error: code }, status);
}

/** True when `Authorization` uses the Bearer scheme; another scheme, such as an AWS signature, is not a bearer. */
export function hasBearerScheme(authorization: string | undefined): boolean {
  return BEARER.test(authorization ?? '');
}

/** Reads a single-valued header. */
export function header(request: GuardedRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The global guard (FR-030, FR-033, FR-036). Denies routes without an access declaration, checks the
 * credential kind and, on writes, the Origin and the presence of a CSRF token before any database call. Then the
 * session, the CSRF token against the session's (before any write the session check makes), and the permission.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuthenticateRequest) private readonly authenticateRequest: AuthenticateRequest,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<RouteAccess | undefined>(ROUTE_ACCESS, [context.getHandler(), context.getClass()]);
    const request = context.switchToHttp().getRequest<GuardedRequest>();
    if (access === undefined) {
      this.logger.error('route_without_access_declaration', { method: request.method, path: request.path });
      throw refuse(500, 'internal');
    }
    if (access.kind === 'public') return true;

    const sessionKey = readCookie(header(request, 'cookie'), SESSION_COOKIE);
    const kind = classifyCredential({ hasSessionCookie: sessionKey !== undefined, hasBearer: hasBearerScheme(header(request, 'authorization')) });
    const group = routeGroupFor(request.path);
    const check = checkCredential(group, kind);
    if (check === 'missing') throw refuse(401, 'unauthenticated');
    if (check === 'wrong_kind') throw refuse(400, 'wrong_credential');
    // Personal access tokens arrive in a later stage; until then every bearer is refused.
    if (group === 'mcp') throw refuse(401, 'unauthenticated');

    const writes = isStateChanging(request.method);
    if (writes && !isAllowedOrigin(header(request, 'origin'), this.config.siteOrigin)) throw refuse(403, 'forbidden');
    const csrfHeader = header(request, 'x-csrf-token');
    if (writes && !csrfHeader) throw refuse(403, 'forbidden');
    const result = await this.authenticateRequest.execute({
      sessionKey: sessionKey!,
      requires: access.kind === 'permission' ? access.permission : 'any_session',
      ...(writes ? { csrfTokenMatches: (sessionToken: string) => csrfTokenMatches(csrfHeader, sessionToken) } : {}),
    });
    if (!result.ok) {
      this.logger.warn('request_refused', { reason: result.reason, path: request.path });
      throw result.status === 'forbidden' ? refuse(403, 'forbidden') : refuse(401, 'unauthenticated');
    }
    request.authSession = result.session;
    return true;
  }
}
