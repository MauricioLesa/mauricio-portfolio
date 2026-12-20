import { setTimeout as sleep } from 'node:timers/promises';
import {
  type CheckResult,
  type Fetcher,
  type Targets,
  ORIGIN_SECRET_HEADER,
  hasErrorBody,
  parseTargets,
  readHidden,
  report,
  row,
  runChecks,
  send,
  servedFromCache,
  setCookieFor,
} from './http-checks';

/** The admin's own session, copied from the browser; kept in memory and sent only to the site. */
export interface SignedInSession {
  sessionCookie: string;
  csrfToken: string;
}

export interface SecurityCheckOptions {
  fetcher?: Fetcher;
  /** Waits before the concurrent last-seen writes; tests pass a no-op. */
  wait?: (milliseconds: number) => Promise<unknown>;
}

/** A well-formed `state`: as long as the API's random values (32 bytes, base64url), so the callback's query schema accepts it. */
const WELL_FORMED_STATE = 'A'.repeat(43);
/** Last-seen is written at most once a minute per session, so the parallel requests wait past that mark. */
const LAST_SEEN_WAIT_MS = 61_000;
const PARALLEL_REQUESTS = 10;
const ECHO_BODY = JSON.stringify({ text: 'deployed check: ñ ✓' });

/** True when the response carries the API's headers (contract, FR-004) and no CORS header (FR-036). */
function apiHeadersOk(response: Response): boolean {
  const headers = response.headers;
  const noCors = [...headers.keys()].every((name) => !name.startsWith('access-control-'));
  return (
    headers.get('cache-control') === 'private, no-store' &&
    headers.get('x-robots-tag') === 'noindex, nofollow' &&
    headers.get('referrer-policy') === 'no-referrer' &&
    headers.get('x-powered-by') === null &&
    noCors
  );
}

/** True when the Set-Cookie line has the attributes every auth cookie needs (contract, Cookies). */
function cookieAttributesOk(line: string | undefined, httpOnly: boolean): boolean {
  if (line === undefined) return false;
  const attributes = line.split(';').slice(1).map((part) => part.trim().toLowerCase());
  return (
    attributes.includes('secure') &&
    attributes.includes('path=/') &&
    attributes.includes('samesite=lax') &&
    attributes.includes('httponly') === httpOnly &&
    !attributes.some((attribute) => attribute.startsWith('domain='))
  );
}

/** True when a CSP header forbids framing (FR-006). */
function forbidsFraming(response: Response): boolean {
  return /frame-ancestors\s+'none'/.test(response.headers.get('content-security-policy') ?? '');
}

/**
 * The stage 2 deployed security check (T065; research R12; the security verification list in tasks.md).
 * Rows that need a session run only when one is given, and the last of them signs it out.
 */
export function checkSecurity({ site, origin }: Targets, session: SignedInSession | undefined, options: SecurityCheckOptions = {}): Promise<CheckResult[]> {
  const fetcher = options.fetcher ?? fetch;
  const wait = options.wait ?? sleep;
  const siteOrigin = site.origin;
  const cookieHeader = session ? `__Host-session=${session.sessionCookie}; __Host-csrf=${session.csrfToken}` : '';
  const signedIn = (headers: Record<string, string> = {}): Record<string, string> => ({ cookie: cookieHeader, ...headers });
  const writeHeaders = (extra: Record<string, string> = {}): Record<string, string> =>
    signedIn({ 'content-type': 'application/json', origin: siteOrigin, 'x-csrf-token': session?.csrfToken ?? '', ...extra });

  const anonymous: Array<readonly [string, () => Promise<CheckResult | CheckResult[]>]> = [
    [
      'public page headers',
      async () => {
        const response = await send(fetcher, site, '/');
        return row('public page headers', "200, CSP frame-ancestors 'none'", `${response.status}${forbidsFraming(response) ? '' : ', no framing rule'}`, response.status === 200 && forbidsFraming(response));
      },
    ],
    [
      '/admin headers',
      async () => {
        const response = await send(fetcher, site, '/admin');
        const headers = response.headers;
        const ok =
          /\bprivate\b/.test(headers.get('cache-control') ?? '') &&
          /\bno-store\b/.test(headers.get('cache-control') ?? '') &&
          headers.get('x-robots-tag') === 'noindex, nofollow' &&
          headers.get('referrer-policy') === 'no-referrer' &&
          forbidsFraming(response);
        return row('/admin headers', '200, no-store, noindex, no-referrer, no framing', `${response.status}${ok ? '' : ', a header differs'}`, response.status === 200 && ok);
      },
    ],
    [
      '/admin not cached',
      async () => {
        await send(fetcher, site, '/admin');
        const second = await send(fetcher, site, '/admin');
        return row('/admin not cached', 'X-Cache never Hit', servedFromCache(second) ? 'Hit' : 'not Hit', !servedFromCache(second));
      },
    ],
    [
      '/admin not listed',
      async () => {
        const sitemap = await (await send(fetcher, site, '/sitemap.xml')).text();
        const robots = await (await send(fetcher, site, '/robots.txt')).text();
        const listed = sitemap.includes('/admin') || robots.includes('/admin');
        return row('/admin not listed', 'absent from sitemap and robots.txt', listed ? 'listed' : 'absent', !listed);
      },
    ],
    [
      'API headers',
      async () => {
        const paths = ['/api/health', '/api/v1/placeholder', '/api/v1/no-such-route'];
        const responses = await Promise.all(paths.map((path) => send(fetcher, site, path)));
        const failing = paths.filter((_, index) => !apiHeadersOk(responses[index]!));
        return row('API headers', 'no-store, noindex, no-referrer, no CORS on 200, 401, 404', failing.length === 0 ? 'all present' : `differ on ${failing.join(' ')}`, failing.length === 0);
      },
    ],
    [
      'API answers not cached',
      async () => {
        await send(fetcher, site, '/api/v1/placeholder');
        const second = await send(fetcher, site, '/api/v1/placeholder');
        return row('API answers not cached', 'X-Cache never Hit', servedFromCache(second) ? 'Hit' : 'not Hit', !servedFromCache(second));
      },
    ],
    [
      'signed out: session and reads',
      async () => {
        const session = await send(fetcher, site, '/api/auth/session');
        const read = await send(fetcher, site, '/api/v1/placeholder');
        const bodies = (await hasErrorBody(session)) && (await hasErrorBody(read));
        const ok = session.status === 401 && read.status === 401 && bodies;
        return row('signed out: session and reads', '401, 401, error body only', `${session.status}, ${read.status}${bodies ? '' : ', other body'}`, ok);
      },
    ],
    [
      'signed out: write',
      async () => {
        const response = await send(fetcher, site, '/api/v1/placeholder/echo', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: siteOrigin },
          body: ECHO_BODY,
        });
        return row('signed out: write', '401', String(response.status), response.status === 401);
      },
    ],
    [
      'wrong credential kind',
      async () => {
        const bearerOnV1 = await send(fetcher, site, '/api/v1/placeholder', { headers: { authorization: 'Bearer check' } });
        const cookieOnMcp = await send(fetcher, site, '/api/mcp/placeholder', { method: 'POST', headers: { cookie: '__Host-session=check' } });
        const bearerOnMcp = await send(fetcher, site, '/api/mcp/placeholder', { method: 'POST', headers: { authorization: 'Bearer check' } });
        const ok = bearerOnV1.status === 400 && cookieOnMcp.status === 400 && bearerOnMcp.status === 401;
        return row('wrong credential kind', 'bearer on v1 400, cookie on MCP 400, unknown bearer 401', `${bearerOnV1.status}, ${cookieOnMcp.status}, ${bearerOnMcp.status}`, ok);
      },
    ],
    [
      'sign-in start',
      async () => {
        const response = await send(fetcher, site, '/api/auth/login?returnTo=/admin');
        const location = response.headers.get('location') ?? '';
        let pkce = false;
        try {
          const target = new URL(location);
          pkce = target.protocol === 'https:' && target.searchParams.get('code_challenge_method') === 'S256' && target.searchParams.get('response_type') === 'code';
        } catch {
          pkce = false;
        }
        const cookieOk = cookieAttributesOk(setCookieFor(response, '__Host-signin'), true);
        const ok = response.status === 302 && pkce && cookieOk;
        return row('sign-in start', '302 to Cognito with PKCE; HttpOnly Secure Lax cookie', `${response.status}${pkce ? '' : ', no PKCE redirect'}${cookieOk ? '' : ', cookie attributes differ'}`, ok);
      },
    ],
    [
      'sign-in query is strict',
      async () => {
        const response = await send(fetcher, site, '/api/auth/login?returnTo=/admin&unexpected=1');
        return row('sign-in query is strict', '400', String(response.status), response.status === 400);
      },
    ],
    [
      'callback without its cookie',
      async () => {
        const response = await send(fetcher, site, `/api/auth/callback?code=check&state=${WELL_FORMED_STATE}`);
        const location = response.headers.get('location') ?? '';
        const ok = response.status === 302 && location.endsWith('/admin/signed-out?reason=signin_failed');
        return row('callback without its cookie', '302 to the failure page', `${response.status}${ok ? '' : ', elsewhere'}`, ok);
      },
    ],
    [
      'function URL without the secret',
      async () => {
        const response = await send(fetcher, origin, '/api/auth/session', { headers: { [ORIGIN_SECRET_HEADER]: '' } });
        return row('function URL without the secret', '403', String(response.status), response.status === 403);
      },
    ],
  ];

  if (!session) {
    return runChecks([...anonymous, ['signed-in rows', async () => row('signed-in rows', 'run with a session', 'skipped, no session given', false)]]);
  }

  const withSession: Array<readonly [string, () => Promise<CheckResult | CheckResult[]>]> = [
    [
      'signed in: session',
      async () => {
        const response = await send(fetcher, site, '/api/auth/session', { headers: signedIn() });
        const body = (await response.json().catch(() => undefined)) as { role?: unknown } | undefined;
        return row('signed in: session', '200, role admin', `${response.status}${body?.role === 'admin' ? '' : ', other role'}`, response.status === 200 && body?.role === 'admin');
      },
    ],
    [
      'signed in: read (database role mapping)',
      async () => {
        const response = await send(fetcher, site, '/api/v1/placeholder', { headers: signedIn() });
        return row('signed in: read (database role mapping)', '200', String(response.status), response.status === 200);
      },
    ],
    [
      'signed in: write',
      async () => {
        const response = await send(fetcher, site, '/api/v1/placeholder/echo', { method: 'POST', headers: writeHeaders(), body: ECHO_BODY });
        const body = (await response.json().catch(() => undefined)) as { bytes?: unknown } | undefined;
        const echoed = body?.bytes === Buffer.byteLength(ECHO_BODY);
        return row('signed in: write', '200, byte count echoed', `${response.status}${echoed ? '' : ', other count'}`, response.status === 200 && echoed);
      },
    ],
    [
      'write without the CSRF header',
      async () => {
        const headers = writeHeaders();
        delete headers['x-csrf-token'];
        const response = await send(fetcher, site, '/api/v1/placeholder/echo', { method: 'POST', headers, body: ECHO_BODY });
        return row('write without the CSRF header', '403', String(response.status), response.status === 403);
      },
    ],
    [
      'write with a wrong CSRF token',
      async () => {
        const response = await send(fetcher, site, '/api/v1/placeholder/echo', { method: 'POST', headers: writeHeaders({ 'x-csrf-token': 'check' }), body: ECHO_BODY });
        return row('write with a wrong CSRF token', '403', String(response.status), response.status === 403);
      },
    ],
    [
      'write from another origin',
      async () => {
        const response = await send(fetcher, site, '/api/v1/placeholder/echo', {
          method: 'POST',
          headers: writeHeaders({ origin: 'https://example.com' }),
          body: ECHO_BODY,
        });
        return row('write from another origin', '403', String(response.status), response.status === 403);
      },
    ],
    [
      'concurrent last-seen writes',
      async () => {
        await wait(LAST_SEEN_WAIT_MS);
        const responses = await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, () => send(fetcher, site, '/api/auth/session', { headers: signedIn() })));
        const statuses = [...new Set(responses.map((response) => response.status))].sort();
        const ok = statuses.length === 1 && statuses[0] === 200;
        return row('concurrent last-seen writes', `${PARALLEL_REQUESTS} x 200`, statuses.join(', '), ok);
      },
    ],
    [
      'sign-out',
      async () => {
        const response = await send(fetcher, site, '/api/auth/logout', { method: 'POST', headers: writeHeaders() });
        const body = (await response.json().catch(() => undefined)) as { logoutUrl?: unknown } | undefined;
        let logoutUrlOk = false;
        try {
          logoutUrlOk = typeof body?.logoutUrl === 'string' && new URL(body.logoutUrl).protocol === 'https:';
        } catch {
          logoutUrlOk = false;
        }
        const cleared = ['__Host-session', '__Host-csrf'].every((name) => /max-age=0/i.test(setCookieFor(response, name) ?? ''));
        const ok = response.status === 200 && logoutUrlOk && cleared;
        return row('sign-out', '200, logout URL, both cookies cleared', `${response.status}${logoutUrlOk ? '' : ', no logout URL'}${cleared ? '' : ', cookies kept'}`, ok);
      },
    ],
    [
      'old cookie after sign-out',
      async () => {
        const response = await send(fetcher, site, '/api/auth/session', { headers: signedIn() });
        return row('old cookie after sign-out', '401', String(response.status), response.status === 401);
      },
    ],
  ];

  return runChecks([...anonymous, ...withSession]);
}

/** Asks for the session at hidden prompts; an empty answer runs the signed-out rows only. */
async function askForSession(): Promise<SignedInSession | undefined> {
  console.log('Signed-in rows: copy the two cookies from the browser (developer tools, Application, Cookies). They are not shown.');
  const sessionCookie = (await readHidden('__Host-session value (empty to skip): ')).trim();
  if (!sessionCookie) return undefined;
  const csrfToken = (await readHidden('__Host-csrf value: ')).trim();
  if (!csrfToken) throw new Error('The signed-in rows need both cookies');
  return { sessionCookie, csrfToken };
}

if (require.main === module) {
  Promise.resolve()
    .then(async () => {
      const targets = parseTargets(process.argv.slice(2));
      const session = await askForSession();
      if (session) console.log('The last signed-in rows wait a minute, then sign this session out.');
      return checkSecurity(targets, session);
    })
    .then(report, (error: unknown) => {
      console.error(error instanceof Error ? error.message : 'check failed');
      process.exitCode = 1;
    });
}
