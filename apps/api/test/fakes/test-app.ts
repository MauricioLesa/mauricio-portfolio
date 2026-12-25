import 'reflect-metadata';
import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { OAuthRecordAdapter } from '../../src/auth/adapters/outbound/db/drizzle-oauth-record-store.js';
import { NotConfiguredConnectionStore } from '../../src/auth/adapters/outbound/not-configured.js';
import type { ConnectionStore } from '../../src/auth/application/ports/connection-store.js';
import type { AppConfig } from '../../src/config/config.js';
import { createApp } from '../../src/create-app.js';
import { JsonLogger } from '../../src/platform/logging/logger.js';
import { FakeIdentityProvider } from './fake-identity-provider.js';
import { FakeTokenVerifier } from './fake-token-verifier.js';
import { InMemorySessionStore } from './in-memory-session-store.js';
import { recordingLineWriter } from './recording-line-writer.js';

/** The site origin the test app trusts for cookie-authenticated writes. */
export const SITE_ORIGIN = 'https://site.example';

export const TEST_CONFIG: AppConfig = { port: 0, commit: 'abcdef1234567890', logLevel: 'info', siteOrigin: SITE_ORIGIN };

/** The `name=value` part of each `Set-Cookie` header, by name. */
export function setCookies(response: Response): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const header of response.headers.getSetCookie()) {
    const [pair] = header.split(';');
    const separator = pair!.indexOf('=');
    cookies.set(pair!.slice(0, separator), pair!.slice(separator + 1));
  }
  return cookies;
}

/** Starts the real app on a free port with fake auth adapters, and offers a full sign-in over HTTP. */
export async function startTestApp(
  config: AppConfig = TEST_CONFIG,
  oauthRecords?: OAuthRecordAdapter,
  connectionStore: ConnectionStore = new NotConfiguredConnectionStore(),
  controllers: Type[] = [],
) {
  const logLines: string[] = [];
  const identityProvider = new FakeIdentityProvider();
  const tokenVerifier = new FakeTokenVerifier();
  const sessionStore = new InMemorySessionStore();
  const app: NestExpressApplication = await createApp(config, {
    logger: new JsonLogger('info', recordingLineWriter(logLines)),
    authPorts: { identityProvider, tokenVerifier, sessionStore, connectionStore, ...(oauthRecords ? { oauthRecords } : {}) },
    controllers,
  });
  await app.listen(0, '127.0.0.1');
  const baseUrl = await app.getUrl();
  let codes = 0;

  /** Sends a request to an API path without following redirects. */
  const send = (path: string, init: RequestInit = {}) => fetch(`${baseUrl}${path}`, { redirect: 'manual', ...init });

  /** Runs login and callback like a browser, the callback with `headers` added; returns the cookies the callback set. */
  async function signIn(previousSessionKey?: string, headers: Record<string, string> = {}): Promise<{ sessionKey: string; csrfToken: string; callback: Response }> {
    const login = await send('/api/auth/login?returnTo=/admin/kanban');
    const authorizeUrl = new URL(login.headers.get('location')!);
    tokenVerifier.issueAdminIdToken(authorizeUrl.searchParams.get('nonce')!);
    const signInCookie = setCookies(login).get('__Host-signin')!;
    codes += 1;
    const cookie = [`__Host-signin=${signInCookie}`, ...(previousSessionKey ? [`__Host-session=${previousSessionKey}`] : [])].join('; ');
    const callback = await send(`/api/auth/callback?code=code-${codes}&state=${authorizeUrl.searchParams.get('state')}`, { headers: { ...headers, cookie } });
    const cookies = setCookies(callback);
    return { sessionKey: cookies.get('__Host-session')!, csrfToken: cookies.get('__Host-csrf')!, callback };
  }

  return { app, baseUrl, send, signIn, logLines, identityProvider, tokenVerifier, sessionStore };
}
