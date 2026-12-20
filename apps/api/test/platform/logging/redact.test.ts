import { describe, expect, it } from 'vitest';
import { REDACTED, redact, withoutQuery } from '../../../src/platform/logging/redact.js';

describe('redact', () => {
  it('replaces sensitive keys at any depth, whatever their case', () => {
    const input = {
      headers: { Authorization: 'Bearer abc', Cookie: 'a=b', 'X-CSRF-Token': 'c', 'X-Forwarded-For': '1.2.3.4', accept: 'json' },
      grants: [{ refresh_token: 'r', id_token: 'i' }],
      query: { code: 'c', state: 's' },
      body: { text: 'hi' },
      ip: '1.2.3.4',
    };
    expect(redact(input)).toStrictEqual({
      headers: { Authorization: REDACTED, Cookie: REDACTED, 'X-CSRF-Token': REDACTED, 'X-Forwarded-For': REDACTED, accept: 'json' },
      grants: [{ refresh_token: REDACTED, id_token: REDACTED }],
      query: { code: REDACTED, state: REDACTED },
      body: REDACTED,
      ip: REDACTED,
    });
  });

  it('removes bearer tokens from free text', () => {
    expect(redact('sent Bearer eyJabc.def to x')).toBe(`sent Bearer ${REDACTED} to x`);
  });

  it.each([
    ['an /api/auth/ query string', 'GET /api/auth/login?returnTo=/admin/x&y=1 failed', `GET /api/auth/login?${REDACTED} failed`],
    ['a code and a state parameter', 'token endpoint https://idp.example/token?code=abc&state=def&x=1', `token endpoint https://idp.example/token?code=${REDACTED}&state=${REDACTED}&x=1`],
    [
      'a token request form body',
      'grant_type=authorization_code&code=abc&code_verifier=def&refresh_token=ghi',
      `grant_type=authorization_code&code=${REDACTED}&code_verifier=${REDACTED}&refresh_token=${REDACTED}`,
    ],
    ['our cookie values', 'cookie __Host-session=abc; __Host-signin=xyz; __Host-csrf=def', `cookie __Host-session=${REDACTED}; __Host-signin=${REDACTED}; __Host-csrf=${REDACTED}`],
  ])('removes %s from free text', (_case, text, expected) => {
    expect(redact(text)).toBe(expected);
  });

  it('stops at cycles and deep nesting', () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    expect(redact(cyclic)).toStrictEqual({ a: 1, self: REDACTED });
    expect(JSON.stringify(redact({ a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }))).toContain(REDACTED);
  });

  it('does not change the input', () => {
    const input = { cookie: 'x' };
    redact(input);
    expect(input).toStrictEqual({ cookie: 'x' });
  });
});

describe('redact key matching', () => {
  it.each(['accessToken', 'refreshToken', 'idToken', 'clientSecret', 'sessionId', 'apiKey', 'x-api-key', 'x-real-ip', 'remoteAddress', 'X_CSRF_TOKEN', 'Set-Cookie'])(
    'redacts %s',
    (key) => {
      expect(redact({ [key]: 'value' })).toStrictEqual({ [key]: REDACTED });
    },
  );

  it.each(['status', 'method', 'path', 'durationMs', 'reason', 'context'])('keeps %s', (key) => {
    expect(redact({ [key]: 'value' })).toStrictEqual({ [key]: 'value' });
  });

  it.each([
    'cloudfront-viewer-address',
    'CloudFront-Viewer-Country',
    'cloudfront-viewer-country-region',
    'cloudfront-viewer-city',
    'cloudfront-viewer-latitude',
    'cloudfront-viewer-postal-code',
    'sourceIp',
    'x-amzn-request-context',
    'forwarded',
    'location',
    'country',
    'region',
    'city',
  ])('redacts %s, a client address or a value derived from one', (key) => {
    expect(redact({ [key]: 'value' })).toStrictEqual({ [key]: REDACTED });
  });

  it('removes credentials from connection strings in text', () => {
    expect(redact('connect postgres://api:s3cret@db.example:5432/app failed')).toBe(`connect postgres://${REDACTED}@db.example:5432/app failed`);
  });
});

describe('withoutQuery', () => {
  it.each([
    ['/api/auth/callback?code=x&state=y', '/api/auth/callback'],
    ['/api/health#frag', '/api/health'],
    ['/api/health', '/api/health'],
  ])('%s → %s', (url, expected) => {
    expect(withoutQuery(url)).toBe(expected);
  });
});
