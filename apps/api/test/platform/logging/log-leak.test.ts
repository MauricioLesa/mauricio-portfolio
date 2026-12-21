import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JsonLogger } from '../../../src/platform/logging/logger.js';
import { startTestApp } from '../../fakes/test-app.js';
import { recordingLineWriter } from '../../fakes/recording-line-writer.js';

/**
 * Fixed secrets fed to the logger (SR-03). API CI searches the whole test run's log output for the
 * `leak-sentinel-` prefix and fails if it appears, so no test name or log message may contain it. It also
 * requires this file's `log_leak_check` line and the test app's `sign_in_failed` line, so it cannot pass on an empty log.
 */
const SENTINEL = {
  sessionCookie: 'leak-sentinel-session-cookie-5d0e',
  signInCookie: 'leak-sentinel-signin-cookie-a83f',
  bearer: 'leak-sentinel-bearer-1c7b',
  code: 'leak-sentinel-code-62e9',
  state: 'leak-sentinel-state-0b4d',
  body: 'leak-sentinel-body-f19a',
} as const;

/** Viewer headers CloudFront would send; the address and city may not reach the log (FR-056). `BO` is too short to search for. */
const VIEWER_IP = '198.51.100.23';
const VIEWER_CITY = 'Sucre';
const VIEWER = { 'cloudfront-viewer-address': `${VIEWER_IP}:4711`, 'cloudfront-viewer-country': 'BO', 'cloudfront-viewer-city': VIEWER_CITY };

const cookieHeader = `__Host-session=${SENTINEL.sessionCookie}; __Host-signin=${SENTINEL.signInCookie}`;

/** Fails with the leaked value's name when any sentinel or viewer value appears in the output. */
function expectNoLeak(output: string): void {
  for (const [name, value] of Object.entries(SENTINEL)) expect(output, name).not.toContain(value);
  expect(output).not.toContain(VIEWER_IP);
  expect(output).not.toContain(VIEWER_CITY);
}

describe('log output (SR-03)', () => {
  let testApp: Awaited<ReturnType<typeof startTestApp>>;

  beforeAll(async () => {
    testApp = await startTestApp();
  });

  afterAll(async () => {
    await testApp.app.close();
  });

  it('a refused sign-in and refused requests carrying a cookie, a bearer, an auth code and a body are logged without them', async () => {
    const callback = await testApp.send(`/api/auth/callback?code=${SENTINEL.code}&state=${SENTINEL.state}`, {
      headers: { ...VIEWER, cookie: cookieHeader, Authorization: `Bearer ${SENTINEL.bearer}` },
    });
    const echo = await testApp.send('/api/v1/placeholder/echo', {
      method: 'POST',
      headers: { ...VIEWER, 'Content-Type': 'application/json', cookie: cookieHeader, Authorization: `Bearer ${SENTINEL.bearer}` },
      body: JSON.stringify({ text: SENTINEL.body }),
    });
    const unknownSession = await testApp.send('/api/v1/placeholder', { headers: { ...VIEWER, cookie: cookieHeader } });
    expect([callback.status, echo.status, unknownSession.status]).toStrictEqual([302, 400, 401]);

    // The request logger writes when each response finishes, which can trail the client's read.
    await expect.poll(() => testApp.logLines.filter((line) => line.includes('"msg":"request"')).length).toBeGreaterThanOrEqual(3);
    const entries = testApp.logLines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(entries).toContainEqual(expect.objectContaining({ msg: 'sign_in_failed', level: 'warn' }));
    expect(entries).toContainEqual(expect.objectContaining({ msg: 'request_refused', level: 'warn' }));
    expect(entries).toContainEqual(expect.objectContaining({ msg: 'request', path: '/api/v1/placeholder/echo', status: 400, level: 'warn' }));
    expectNoLeak(testApp.logLines.join('\n'));
  });

  it('fields and error text holding every secret are redacted', () => {
    const lines: string[] = [];
    const logger = new JsonLogger('info', recordingLineWriter(lines));
    logger.warn('log_leak_check', {
      headers: { ...VIEWER, cookie: cookieHeader, authorization: `Bearer ${SENTINEL.bearer}`, 'set-cookie': [`__Host-session=${SENTINEL.sessionCookie}; Secure`] },
      url: `/api/auth/callback?code=${SENTINEL.code}&state=${SENTINEL.state}`,
      query: { code: SENTINEL.code, state: SENTINEL.state },
      body: { text: SENTINEL.body },
    });
    logger.error(new Error(`token exchange failed: https://idp.example/oauth2/token?code=${SENTINEL.code} with Bearer ${SENTINEL.bearer}, cookie __Host-session=${SENTINEL.sessionCookie}`));
    expect(lines).toHaveLength(2);
    expectNoLeak(lines.join('\n'));
  });
});
