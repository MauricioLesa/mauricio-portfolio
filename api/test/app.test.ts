import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';
import { API_RESPONSE_HEADERS } from '../src/platform/http/api-response-headers.middleware.js';
import { JsonLogger } from '../src/platform/logging/logger.js';

let app: NestExpressApplication;
let baseUrl: string;
const logLines: string[] = [];

beforeAll(async () => {
  const logger = new JsonLogger('info', (line) => logLines.push(line));
  app = await createApp({ port: 0, commit: 'abcdef1234567890', logLevel: 'info' }, logger);
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  logLines.length = 0;
});

/** Sends a POST with a raw body to an API path. */
function post(path: string, body: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
}

/** Waits until the request logger has written a line, since it logs when the response finishes. */
async function nextRequestLog(): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 50 && !logLines.some((line) => line.includes('"msg":"request"')); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return JSON.parse(logLines.find((line) => line.includes('"msg":"request"'))!) as Record<string, unknown>;
}

describe('routes', () => {
  it('GET /api/health returns the status and the 7-character commit', async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ status: 'ok', commit: 'abcdef1' });
  });

  it('GET /api/v1/placeholder returns the fixed body', async () => {
    const response = await fetch(`${baseUrl}/api/v1/placeholder`);
    expect(await response.json()).toStrictEqual({ message: 'placeholder' });
  });

  it('POST /api/mcp/placeholder returns the fixed body', async () => {
    const response = await fetch(`${baseUrl}/api/mcp/placeholder`, { method: 'POST' });
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ message: 'placeholder' });
  });
});

describe('error bodies', () => {
  it.each([
    ['an unknown route', () => fetch(`${baseUrl}/api/unknown`), 404, 'not_found'],
    ['malformed JSON', () => post('/api/mcp/placeholder', '{"text":'), 400, 'bad_request'],
    ['a body over 100 KB', () => post('/api/mcp/placeholder', JSON.stringify({ text: 'a'.repeat(101 * 1024) })), 413, 'payload_too_large'],
  ])('%s answers only a short code', async (_case, send, status, code) => {
    const response = await send();
    expect(response.status).toBe(status);
    expect(await response.json()).toStrictEqual({ error: code });
  });
});

describe('response headers', () => {
  const crossOrigin = { Origin: 'https://other.example' };
  const requests: Array<[string, () => Promise<Response>]> = [
    ['health', () => fetch(`${baseUrl}/api/health`, { headers: crossOrigin })],
    ['placeholder', () => fetch(`${baseUrl}/api/v1/placeholder`, { headers: crossOrigin })],
    ['unknown route', () => fetch(`${baseUrl}/api/unknown`, { headers: crossOrigin })],
    ['malformed JSON', () => post('/api/mcp/placeholder', '{', crossOrigin)],
    ['body over 100 KB', () => post('/api/mcp/placeholder', JSON.stringify({ text: 'a'.repeat(101 * 1024) }), crossOrigin)],
    ['CORS preflight', () => fetch(`${baseUrl}/api/v1/placeholder`, { method: 'OPTIONS', headers: { ...crossOrigin, 'Access-Control-Request-Method': 'GET' } })],
  ];

  it.each(requests)('%s carries the API headers, no CORS and no X-Powered-By', async (_case, send) => {
    const response = await send();
    for (const [name, value] of Object.entries(API_RESPONSE_HEADERS)) expect(response.headers.get(name)).toBe(value);
    expect(response.headers.get('x-powered-by')).toBeNull();
    expect([...response.headers.keys()].filter((name) => name.startsWith('access-control-'))).toStrictEqual([]);
  });
});

describe('request log', () => {
  it('writes method, path, status and duration, without the query string or credentials', async () => {
    await fetch(`${baseUrl}/api/v1/placeholder?code=secret-code&state=secret-state`, {
      headers: { Cookie: '__Host-session=secret-cookie', Authorization: 'Bearer secret-token' },
    });
    const entry = await nextRequestLog();
    expect(entry).toMatchObject({ level: 'info', method: 'GET', path: '/api/v1/placeholder', status: 200 });
    expect(typeof entry.durationMs).toBe('number');
    expect(logLines.join('\n')).not.toMatch(/secret-(code|state|cookie|token)/);
  });

  it('logs a 4xx at warn level', async () => {
    await fetch(`${baseUrl}/api/unknown`);
    expect(await nextRequestLog()).toMatchObject({ level: 'warn', path: '/api/unknown', status: 404 });
  });
});
