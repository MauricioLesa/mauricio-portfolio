import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN_SECRET_HEADER, originSecretMatches } from '../../../src/platform/http/origin-secret.middleware.js';
import { startTestApp, TEST_CONFIG } from '../../fakes/test-app.js';

const CURRENT = 'current-origin-secret-0123456789abcdef';
const PREVIOUS = 'previous-origin-secret-0123456789abcdef';

describe('originSecretMatches', () => {
  it('accepts the current or the previous secret', () => {
    expect(originSecretMatches(CURRENT, [CURRENT, PREVIOUS])).toBe(true);
    expect(originSecretMatches(PREVIOUS, [CURRENT, PREVIOUS])).toBe(true);
  });

  it.each([
    ['a missing header', undefined],
    ['a repeated header', [CURRENT, CURRENT]],
    ['an empty value', ''],
    ['a prefix of the secret', CURRENT.slice(0, -1)],
    ['the secret with a suffix', `${CURRENT}x`],
  ])('refuses %s', (_case, header) => {
    expect(originSecretMatches(header, [CURRENT])).toBe(false);
  });
});

describe('the origin secret check', () => {
  let testApp: Awaited<ReturnType<typeof startTestApp>>;

  beforeAll(async () => {
    testApp = await startTestApp({ ...TEST_CONFIG, originSecrets: [CURRENT] });
  });

  afterAll(async () => {
    await testApp.app.close();
  });

  it('answers 403 before any route, the health check included', async () => {
    const response = await testApp.send('/api/health');
    expect(response.status).toBe(403);
    expect(await response.json()).toStrictEqual({ error: 'forbidden' });
  });

  it('answers 403 to a wrong secret before the body is parsed', async () => {
    const response = await testApp.send('/api/mcp/placeholder', {
      method: 'POST',
      headers: { [ORIGIN_SECRET_HEADER]: 'wrong-origin-secret-0123456789abcdef', 'Content-Type': 'application/json' },
      body: '{"malformed":',
    });
    expect(response.status).toBe(403);
  });

  it('lets a request with the secret reach the route', async () => {
    const response = await testApp.send('/api/health', { headers: { [ORIGIN_SECRET_HEADER]: CURRENT } });
    expect(response.status).toBe(200);
  });

  it('passes the caller’s Authorization header and body through to the route', async () => {
    const response = await testApp.send('/api/mcp/placeholder', {
      method: 'POST',
      headers: { [ORIGIN_SECRET_HEADER]: CURRENT, Authorization: 'Bearer not-a-real-token', 'Content-Type': 'application/json' },
      body: '{"text":"hi"}',
    });
    // The bearer reached the auth guard, which refuses the unknown token, rather than the origin check.
    expect(response.status).toBe(401);
  });

  it('never writes the secret to the log', async () => {
    await testApp.send('/api/health', { headers: { [ORIGIN_SECRET_HEADER]: CURRENT } });
    await testApp.send('/api/health', { headers: { [ORIGIN_SECRET_HEADER]: 'wrong-origin-secret-0123456789abcdef' } });
    expect(testApp.logLines.join('\n')).not.toMatch(/origin-secret-0123/);
  });
});
