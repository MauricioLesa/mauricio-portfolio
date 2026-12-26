import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { bearerToken, type GuardedRequest, SessionGuard } from '../../../../src/auth/adapters/inbound/http/session.guard.js';
import { ROUTE_ACCESS, type RouteAccess } from '../../../../src/auth/adapters/inbound/http/permission.decorators.js';
import type { Permission } from '../../../../src/auth/domain/permissions.js';
import { JsonLogger } from '../../../../src/platform/logging/logger.js';
import { authFixture } from '../../../fakes/auth-fixture.js';
import { TEST_CONFIG } from '../../../fakes/test-app.js';

/** A guard over fresh fakes, and a way to run it for a handler with the given declaration. */
function guardFor(access: RouteAccess | undefined) {
  const fixture = authFixture();
  const logLines: string[] = [];
  const guard = new SessionGuard(new Reflector(), fixture.authenticateRequest, fixture.authenticateApp, TEST_CONFIG, new JsonLogger('info', (line) => logLines.push(line)));
  const handler = () => undefined;
  if (access !== undefined) Reflect.defineMetadata(ROUTE_ACCESS, access, handler);
  const run = (request: Partial<GuardedRequest>) => {
    const full: GuardedRequest = { method: 'GET', path: '/api/v1/test', headers: {}, ...request };
    const context = {
      getHandler: () => handler,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => full }),
    } as unknown as ExecutionContext;
    return guard.canActivate(context).then(
      () => ({ status: 200, request: full }),
      (error: { getStatus: () => number }) => ({ status: error.getStatus(), request: full }),
    );
  };
  return { ...fixture, run, logLines };
}

describe('SessionGuard', () => {
  it('denies a route without a declaration with 500 and logs it', async () => {
    const { run, logLines } = guardFor(undefined);
    expect((await run({})).status).toBe(500);
    expect(logLines.join()).toContain('route_without_access_declaration');
  });

  it('lets a public route through without a credential', async () => {
    expect((await guardFor({ kind: 'public' }).run({})).status).toBe(200);
  });

  it('refuses a permission the role lacks with 403', async () => {
    const { run, signInAdmin } = guardFor({ kind: 'permission', permission: 'test:never-granted' as Permission });
    const sessionKey = await signInAdmin();
    expect((await run({ headers: { cookie: `__Host-session=${sessionKey}` } })).status).toBe(403);
  });

  it('attaches the session for a permitted request', async () => {
    const { run, signInAdmin } = guardFor({ kind: 'permission', permission: 'placeholder:read' });
    const sessionKey = await signInAdmin();
    const result = await run({ headers: { cookie: `__Host-session=${sessionKey}` } });
    expect(result.status).toBe(200);
    expect(result.request.authSession?.role).toBe('admin');
  });

  it('accepts a lower-case bearer scheme as a bearer', async () => {
    expect((await guardFor({ kind: 'any_session' }).run({ headers: { authorization: 'bearer x' } })).status).toBe(400);
  });
});

describe('bearerToken', () => {
  it('reads one well-formed token after the Bearer scheme, in any case', () => {
    expect(bearerToken('Bearer abc-123.x_y~z+/=')).toBe('abc-123.x_y~z+/=');
    expect(bearerToken('bearer abc')).toBe('abc');
  });

  it('reads nothing from another scheme, an empty token, or more than one token', () => {
    for (const header of [undefined, '', 'Basic abc', 'Bearer ', 'Bearer a b', 'Bearer a,b', 'Bearerabc']) expect(bearerToken(header), String(header)).toBeUndefined();
  });
});
