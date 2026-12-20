import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { API_RESPONSE_HEADERS } from '../src/platform/http/api-response-headers.middleware.js';
import { SITE_ORIGIN, startTestApp } from './fakes/test-app.js';

let testApp: Awaited<ReturnType<typeof startTestApp>>;
let session: { sessionKey: string; csrfToken: string };

beforeAll(async () => {
  testApp = await startTestApp();
  session = await testApp.signIn();
});

afterAll(async () => {
  await testApp.app.close();
});

beforeEach(() => {
  testApp.logLines.length = 0;
});

/** Sends a POST with a raw body to an API path. */
function post(path: string, body: string, headers: Record<string, string> = {}): Promise<Response> {
  return testApp.send(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
}

/** Waits until the request logger has written a line, since it logs when the response finishes. */
async function nextRequestLog(): Promise<Record<string, unknown>> {
  const { logLines } = testApp;
  for (let attempt = 0; attempt < 50 && !logLines.some((line) => line.includes('"msg":"request"')); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return JSON.parse(logLines.find((line) => line.includes('"msg":"request"'))!) as Record<string, unknown>;
}

describe('routes', () => {
  it('GET /api/health is public and returns the status and the 7-character commit', async () => {
    const response = await testApp.send('/api/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ status: 'ok', commit: 'abcdef1' });
  });

  it('GET /api/v1/placeholder returns the fixed body to a signed-in admin', async () => {
    const response = await testApp.send('/api/v1/placeholder', { headers: { cookie: `__Host-session=${session.sessionKey}` } });
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ message: 'placeholder', bearerReceived: false });
  });
});

describe('error bodies', () => {
  it.each([
    ['an unknown route', () => testApp.send('/api/unknown'), 404, 'not_found'],
    ['malformed JSON', () => post('/api/mcp/placeholder', '{"text":'), 400, 'bad_request'],
    ['a body over 100 KB', () => post('/api/mcp/placeholder', JSON.stringify({ text: 'a'.repeat(101 * 1024) })), 413, 'payload_too_large'],
    ['no credential', () => testApp.send('/api/v1/placeholder'), 401, 'unauthenticated'],
  ])('%s answers only a short code', async (_case, send, status, code) => {
    const response = await send();
    expect(response.status).toBe(status);
    expect(await response.json()).toStrictEqual({ error: code });
  });
});

describe('response headers', () => {
  const crossOrigin = { Origin: 'https://other.example' };
  const requests: Array<[string, () => Promise<Response>]> = [
    ['health', () => testApp.send('/api/health', { headers: crossOrigin })],
    ['placeholder', () => testApp.send('/api/v1/placeholder', { headers: { ...crossOrigin, cookie: `__Host-session=${session.sessionKey}` } })],
    ['unknown route', () => testApp.send('/api/unknown', { headers: crossOrigin })],
    ['malformed JSON', () => post('/api/mcp/placeholder', '{', crossOrigin)],
    ['body over 100 KB', () => post('/api/mcp/placeholder', JSON.stringify({ text: 'a'.repeat(101 * 1024) }), crossOrigin)],
    ['echo without the CSRF token', () => post('/api/v1/placeholder/echo', '{"text":"a"}', { Origin: SITE_ORIGIN, cookie: `__Host-session=${session.sessionKey}; __Host-csrf=${session.csrfToken}` })],
    ['echo with a bad body', () => post('/api/v1/placeholder/echo', '{"text":1}', { Origin: SITE_ORIGIN, cookie: `__Host-session=${session.sessionKey}; __Host-csrf=${session.csrfToken}`, 'x-csrf-token': session.csrfToken })],
    ['CORS preflight', () => testApp.send('/api/v1/placeholder', { method: 'OPTIONS', headers: { ...crossOrigin, 'Access-Control-Request-Method': 'GET' } })],
  ];

  it('the echo refusals are the ones meant: 403 without the CSRF token, 400 for a bad body', async () => {
    const statuses = await Promise.all(requests.filter(([name]) => name.startsWith('echo')).map(async ([, send]) => (await send()).status));
    expect(statuses).toStrictEqual([403, 400]);
  });

  it.each(requests)('%s carries the API headers, no CORS and no X-Powered-By', async (_case, send) => {
    const response = await send();
    for (const [name, value] of Object.entries(API_RESPONSE_HEADERS)) expect(response.headers.get(name)).toBe(value);
    expect(response.headers.get('x-powered-by')).toBeNull();
    expect([...response.headers.keys()].filter((name) => name.startsWith('access-control-'))).toStrictEqual([]);
  });
});

describe('request log', () => {
  it('writes method, path, status and duration, without the query string or credentials', async () => {
    await testApp.send('/api/v1/placeholder?code=secret-code&state=secret-state', {
      headers: { cookie: `__Host-session=${session.sessionKey}`, Origin: SITE_ORIGIN },
    });
    const entry = await nextRequestLog();
    expect(entry).toMatchObject({ level: 'info', method: 'GET', path: '/api/v1/placeholder', status: 200 });
    expect(typeof entry.durationMs).toBe('number');
    const output = testApp.logLines.join('\n');
    expect(output).not.toMatch(/secret-(code|state)/);
    expect(output).not.toContain(session.sessionKey);
  });

  it('never writes a bearer value or cookie to the log', async () => {
    await testApp.send('/api/health', { headers: { Authorization: 'Bearer secret-token', cookie: '__Host-session=secret-cookie' } });
    await nextRequestLog();
    expect(testApp.logLines.join('\n')).not.toMatch(/secret-(token|cookie)/);
  });

  it('logs a 4xx at warn level', async () => {
    await testApp.send('/api/unknown');
    expect(await nextRequestLog()).toMatchObject({ level: 'warn', path: '/api/unknown', status: 404 });
  });
});
