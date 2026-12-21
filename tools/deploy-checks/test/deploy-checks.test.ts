import { afterEach, describe, expect, it } from 'vitest';
import { checkApiOrigin } from '../check-api-origin';
import { checkSecurity } from '../check-security';
import { type CheckResult, formatTable, parseTargets } from '../http-checks';
import { FAKE_CSRF, FAKE_SESSION, type FakeDeployment, type FakeFaults, startFakeDeployment } from './fake-deployment';

let deployment: FakeDeployment | undefined;

afterEach(async () => {
  await deployment?.close();
  deployment = undefined;
});

/** Starts a fake deployment with the given faults. */
async function fake(faults: FakeFaults = {}): Promise<FakeDeployment> {
  deployment = await startFakeDeployment(faults);
  return deployment;
}

const session = { sessionCookie: FAKE_SESSION, csrfToken: FAKE_CSRF };
const noWait = async (): Promise<void> => {};
const failing = (results: CheckResult[]): string[] => results.filter((result) => !result.ok).map((result) => result.name);

describe('parseTargets', () => {
  it('accepts https URLs and bare hosts, and refuses http or a missing flag', () => {
    const targets = parseTargets(['--site', 'https://d1.cloudfront.net/x', '--origin', 'abc.lambda-url.us-east-2.on.aws']);
    expect([targets.site.href, targets.origin.href]).toEqual(['https://d1.cloudfront.net/', 'https://abc.lambda-url.us-east-2.on.aws/']);
    expect(() => parseTargets(['--site', 'http://d1.cloudfront.net', '--origin', 'a.on.aws'])).toThrow(/https/);
    expect(() => parseTargets(['--site', 'https://d1.cloudfront.net'])).toThrow(/--origin/);
  });
});

describe('check:api-origin', () => {
  it('passes every row on a correct deployment', async () => {
    const { site, origin } = await fake();
    expect(failing(await checkApiOrigin({ site, origin }))).toEqual([]);
  });

  it('fails the function URL rows when the origin answers without the secret', async () => {
    const { site, origin } = await fake({ originAnswersWithoutSecret: true });
    expect(failing(await checkApiOrigin({ site, origin }))).toEqual([
      'function URL without the secret',
      'function URL with a wrong secret',
      'function URL write without the secret',
    ]);
  });

  it('fails when an API answer comes from the CloudFront cache', async () => {
    const { site, origin } = await fake({ apiCached: true });
    expect(failing(await checkApiOrigin({ site, origin }))).toEqual(['API answers are not cached']);
  });

  it('reports an unreachable host as a failed row', async () => {
    const { site } = await fake();
    const results = await checkApiOrigin({ site, origin: new URL('http://127.0.0.1:1') });
    expect(results.find((result) => result.name === 'function URL without the secret')).toMatchObject({ ok: false, actual: 'error (TypeError)' });
  });
});

describe('check:security', () => {
  it('passes every row, signs the session out, and never sends or prints the cookies elsewhere', async () => {
    const { site, origin, cookiesSeenByOrigin } = await fake();
    const results = await checkSecurity({ site, origin }, session, { wait: noWait });
    expect(failing(results)).toEqual([]);
    const table = formatTable(results);
    expect(table).not.toContain(FAKE_SESSION);
    expect(table).not.toContain(FAKE_CSRF);
    expect(cookiesSeenByOrigin.join('')).not.toContain(FAKE_SESSION);
  });

  it('fails the CSRF rows when writes are accepted without a valid token or origin', async () => {
    const { site, origin } = await fake({ csrfNotChecked: true });
    expect(failing(await checkSecurity({ site, origin }, session, { wait: noWait }))).toEqual([
      'write without the CSRF header',
      'write with a wrong CSRF token',
      'write from another origin',
    ]);
  });

  it('fails the sign-in row when the sign-in cookie is readable by scripts', async () => {
    const { site, origin } = await fake({ signInCookieWithoutHttpOnly: true });
    expect(failing(await checkSecurity({ site, origin }, session, { wait: noWait }))).toEqual(['sign-in start']);
  });

  it('fails the nonce row when /admin repeats its nonce', async () => {
    const { site, origin } = await fake({ adminNonceRepeated: true });
    expect(failing(await checkSecurity({ site, origin }, session, { wait: noWait }))).toEqual(['/admin nonce per request']);
  });

  it('fails both admin rows and the nonce row when the admin policy allows inline scripts', async () => {
    const { site, origin } = await fake({ adminUnsafeInline: true });
    expect(failing(await checkSecurity({ site, origin }, session, { wait: noWait }))).toEqual(['/admin headers', '/admin/signed-out headers', '/admin nonce per request']);
  });

  it('fails the public page row when the public policy lets pages connect anywhere', async () => {
    const { site, origin } = await fake({ publicConnectAnywhere: true });
    expect(failing(await checkSecurity({ site, origin }, session, { wait: noWait }))).toEqual(['public page headers']);
  });

  it('fails the API headers row when API answers carry a page policy', async () => {
    const { site, origin } = await fake({ apiWithoutCsp: true });
    expect(failing(await checkSecurity({ site, origin }, session, { wait: noWait }))).toEqual(['API headers']);
  });

  it('fails every page header row when pages send two CSP headers', async () => {
    const { site, origin } = await fake({ duplicateCsp: true });
    expect(failing(await checkSecurity({ site, origin }, session, { wait: noWait }))).toEqual(['public page headers', '/admin headers', '/admin/signed-out headers']);
  });

  it('fails the public page row when the public policy allows scripts from elsewhere', async () => {
    const { site, origin } = await fake({ publicScriptsFromElsewhere: true });
    expect(failing(await checkSecurity({ site, origin }, session, { wait: noWait }))).toEqual(['public page headers']);
  });

  it('without a session, runs the signed-out rows and fails on the skipped signed-in ones', async () => {
    const { site, origin } = await fake();
    expect(failing(await checkSecurity({ site, origin }, undefined))).toEqual(['signed-in rows']);
  });
});
