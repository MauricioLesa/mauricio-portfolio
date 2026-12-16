import { describe, expect, it } from 'vitest';
import { REDACTED, redact, withoutQuery } from '../../../src/platform/logging/redact.js';

describe('redact', () => {
  it('replaces sensitive keys at any depth, whatever their case', () => {
    const input = {
      headers: { Authorization: 'Bearer abc', Cookie: 'a=b', 'X-CSRF-Token': 'c', 'X-Forwarded-For': '1.2.3.4', accept: 'json' },
      tokens: [{ refresh_token: 'r', id_token: 'i' }],
      query: { code: 'c', state: 's' },
      body: { text: 'hi' },
      ip: '1.2.3.4',
    };
    expect(redact(input)).toStrictEqual({
      headers: { Authorization: REDACTED, Cookie: REDACTED, 'X-CSRF-Token': REDACTED, 'X-Forwarded-For': REDACTED, accept: 'json' },
      tokens: [{ refresh_token: REDACTED, id_token: REDACTED }],
      query: { code: REDACTED, state: REDACTED },
      body: REDACTED,
      ip: REDACTED,
    });
  });

  it('removes bearer tokens from free text', () => {
    expect(redact('sent Bearer eyJabc.def to x')).toBe(`sent Bearer ${REDACTED} to x`);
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

describe('withoutQuery', () => {
  it.each([
    ['/api/auth/callback?code=x&state=y', '/api/auth/callback'],
    ['/api/health#frag', '/api/health'],
    ['/api/health', '/api/health'],
  ])('%s → %s', (url, expected) => {
    expect(withoutQuery(url)).toBe(expected);
  });
});
