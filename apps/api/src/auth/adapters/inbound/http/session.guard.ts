import { type CanActivate, type ExecutionContext, HttpException, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { APP_CONFIG, type AppConfig } from '../../../../config/config.js';
import { JsonLogger } from '../../../../platform/logging/logger.js';
import { AuthenticateApp } from '../../../application/authenticate-app.js';
import { AuthenticateRequest } from '../../../application/authenticate-request.js';
import type { Connection } from '../../../domain/connection.js';
import { checkCredential, classifyCredential, type CredentialKind, routeGroupFor } from '../../../domain/credential-kind.js';
import type { Session } from '../../../domain/session.js';
import { SESSION_COOKIE, readCookie } from './auth-cookies.js';
import { csrfTokenMatches, isAllowedOrigin, isStateChanging } from './csrf.js';
import { PROTECTED_RESOURCE_METADATA_PATH } from './oauth-discovery.js';
import { ROUTE_ACCESS, type RouteAccess } from './permission.decorators.js';

/** The parts of an HTTP request the guard reads, plus the session or the app connection it attaches. */
export interface GuardedRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  authSession?: Session;
  /** On MCP routes, the connection whose token made the request. */
  appConnection?: Connection;
}

/** The part of an HTTP response the guard writes. */
interface GuardedResponse {
  setHeader(name: string, value: string): void;
}

/** Bearer scheme in `Authorization`, case-insensitive as RFC 9110 allows. */
const BEARER = /^bearer\s+\S/i;
/** A bearer credential: the scheme, then one token of RFC 6750's characters. */
const BEARER_TOKEN = /^bearer +([\w\-.~+/]+=*) *$/i;

/** An error answered as `{ "error": code }` by the error filter. */
function refuse(status: number, code: string): HttpException {
  return new HttpException({ error: code }, status);
}

/** True when `Authorization` uses the Bearer scheme; another scheme, such as an AWS signature, is not a bearer. */
export function hasBearerScheme(authorization: string | undefined): boolean {
  return BEARER.test(authorization ?? '');
}

/** The token in a Bearer `Authorization` header, or undefined when it is not one well-formed token. */
export function bearerToken(authorization: string | undefined): string | undefined {
  return BEARER_TOKEN.exec(authorization ?? '')?.[1];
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
    @Inject(AuthenticateApp) private readonly authenticateApp: AuthenticateApp,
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
    if (group === 'mcp') return this.checkApp(access, request, context.switchToHttp().getResponse<GuardedResponse>(), kind);
    const check = checkCredential(group, kind);
    if (check === 'missing') throw refuse(401, 'unauthenticated');
    if (check === 'wrong_kind') throw refuse(400, 'wrong_credential');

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

  /**
   * MCP routes: no browser Origin but the site's, a bearer and nothing else, then the app's token and connection.
   * Every 401 names the resource metadata, so an MCP client can find where to sign in (RFC 9728).
   */
  private async checkApp(access: RouteAccess, request: GuardedRequest, response: GuardedResponse, kind: CredentialKind): Promise<boolean> {
    const origin = header(request, 'origin');
    if (origin !== undefined && !isAllowedOrigin(origin, this.config.siteOrigin)) throw refuse(403, 'forbidden');
    const check = checkCredential('mcp', kind);
    if (check === 'wrong_kind') throw refuse(400, 'wrong_credential');
    const metadata = `resource_metadata="${this.config.siteOrigin}${PROTECTED_RESOURCE_METADATA_PATH}"`;
    if (check === 'missing') {
      response.setHeader('WWW-Authenticate', `Bearer ${metadata}`);
      throw refuse(401, 'unauthenticated');
    }
    if (access.kind !== 'permission') {
      // An app acts only through a permission it was granted; any other declaration on an MCP route is a mistake.
      this.logger.error('mcp_route_without_permission', { method: request.method, path: request.path });
      throw refuse(500, 'internal');
    }
    const token = bearerToken(header(request, 'authorization'));
    const result = token === undefined ? undefined : await this.authenticateApp.execute({ token, requires: access.permission });
    if (result?.ok) {
      request.appConnection = result.connection;
      return true;
    }
    this.logger.warn('request_refused', { reason: result?.reason ?? 'malformed_token', path: request.path });
    if (result?.status === 'forbidden') {
      response.setHeader('WWW-Authenticate', `Bearer error="insufficient_scope", scope="${access.permission}", ${metadata}`);
      throw refuse(403, 'insufficient_scope');
    }
    response.setHeader('WWW-Authenticate', `Bearer error="invalid_token", ${metadata}`);
    throw refuse(401, 'unauthenticated');
  }
}
