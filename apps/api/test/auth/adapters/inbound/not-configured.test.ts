import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signInCookie } from '../../../../src/auth/adapters/inbound/http/auth-cookies.js';
import { createApp } from '../../../../src/create-app.js';
import { JsonLogger } from '../../../../src/platform/logging/logger.js';
import { TEST_CONFIG } from '../../../fakes/test-app.js';

let app: NestExpressApplication;
let baseUrl: string;

beforeAll(async () => {
  app = await createApp(TEST_CONFIG, { logger: new JsonLogger('error', () => undefined) });
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

afterAll(async () => {
  await app.close();
});

/** Sends a request without following redirects. */
const send = (path: string, headers: Record<string, string> = {}) => fetch(`${baseUrl}${path}`, { redirect: 'manual', headers });

describe('the app before the outbound adapters exist', () => {
  it('serves health and refuses a request with no credential', async () => {
    expect((await send('/api/health')).status).toBe(200);
    expect((await send('/api/v1/placeholder')).status).toBe(401);
  });

  it('fails closed: login and a session cookie answer 500, a callback goes to the failure page', async () => {
    expect((await send('/api/auth/login')).status).toBe(500);
    expect((await send('/api/v1/placeholder', { cookie: '__Host-session=anything' })).status).toBe(500);
    // A valid sign-in cookie, so the callback reaches the identity provider, which is not configured.
    const signIn = { state: 's'.repeat(43), codeVerifier: 'v'.repeat(43), nonce: 'n'.repeat(43), returnTo: '/admin', issuedAt: new Date() };
    const cookie = signInCookie(signIn).split(';')[0]!;
    const callback = await send(`/api/auth/callback?code=c&state=${signIn.state}`, { cookie });
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/admin/signed-out?reason=signin_failed');
  });
});
