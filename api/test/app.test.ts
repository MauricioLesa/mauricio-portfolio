import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';
import { API_RESPONSE_HEADERS } from '../src/http/api-response-headers.js';

let app: NestExpressApplication;
let baseUrl: string;

beforeAll(async () => {
  process.env.COMMIT = 'abcdef1234567890';
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

afterAll(async () => {
  await app.close();
  delete process.env.COMMIT;
});

/** Sends a JSON POST to an API path. */
function postJson(path: string, body: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
}

describe('GET /api/health', () => {
  it('returns only the status and the 7-character commit', async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ status: 'ok', commit: 'abcdef1' });
  });
});

describe('GET /api/v1/placeholder', () => {
  it.each([
    ['a Bearer token', { Authorization: 'Bearer x' }, true],
    ['a SigV4 signature', { Authorization: 'AWS4-HMAC-SHA256 Credential=x' }, false],
    ['no Authorization header', {}, false],
  ])('reports bearerReceived for %s', async (_case, headers, expected) => {
    const response = await fetch(`${baseUrl}/api/v1/placeholder`, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ message: 'placeholder', bearerReceived: expected });
  });
});

describe('POST /api/v1/placeholder/echo', () => {
  it('echoes the request body length and bearerReceived', async () => {
    const body = JSON.stringify({ text: 'hello' });
    const response = await postJson('/api/v1/placeholder/echo', body, { Authorization: 'Bearer check' });
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ bytes: Buffer.byteLength(body), bearerReceived: true });
  });

  it.each([
    ['an unknown field', JSON.stringify({ text: 'hi', extra: 1 })],
    ['a missing field', JSON.stringify({})],
    ['text over 1000 characters', JSON.stringify({ text: 'a'.repeat(1001) })],
  ])('rejects %s with 400 and no detail', async (_case, body) => {
    const response = await postJson('/api/v1/placeholder/echo', body);
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: 'invalid_body' });
  });

  it('rejects a body over 100 KB with 413', async () => {
    const response = await postJson('/api/v1/placeholder/echo', JSON.stringify({ text: 'a'.repeat(101 * 1024) }));
    expect(response.status).toBe(413);
  });
});

describe('POST /api/mcp/placeholder', () => {
  it('returns the fixed placeholder body', async () => {
    const response = await fetch(`${baseUrl}/api/mcp/placeholder`, { method: 'POST' });
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ message: 'placeholder' });
  });
});

describe('response headers', () => {
  const crossOrigin = { Origin: 'https://other.example' };
  const oversizedBody = JSON.stringify({ text: 'a'.repeat(101 * 1024) });
  const requests: Array<[string, () => Promise<Response>]> = [
    ['health', () => fetch(`${baseUrl}/api/health`, { headers: crossOrigin })],
    ['placeholder read', () => fetch(`${baseUrl}/api/v1/placeholder`, { headers: crossOrigin })],
    ['echo', () => postJson('/api/v1/placeholder/echo', JSON.stringify({ text: 'x' }), crossOrigin)],
    ['echo 400', () => postJson('/api/v1/placeholder/echo', '{}', crossOrigin)],
    ['echo 413', () => postJson('/api/v1/placeholder/echo', oversizedBody, crossOrigin)],
    ['mcp placeholder', () => fetch(`${baseUrl}/api/mcp/placeholder`, { method: 'POST', headers: crossOrigin })],
    ['unknown route', () => fetch(`${baseUrl}/api/nope`, { headers: crossOrigin })],
    ['CORS preflight', () => fetch(`${baseUrl}/api/v1/placeholder`, { method: 'OPTIONS', headers: { ...crossOrigin, 'Access-Control-Request-Method': 'GET' } })],
  ];

  it.each(requests)('%s carries the API headers, no CORS and no X-Powered-By', async (_case, send) => {
    const response = await send();
    for (const [name, value] of Object.entries(API_RESPONSE_HEADERS)) expect(response.headers.get(name)).toBe(value);
    expect(response.headers.get('x-powered-by')).toBeNull();
    expect([...response.headers.keys()].filter((name) => name.startsWith('access-control-'))).toStrictEqual([]);
  });
});
