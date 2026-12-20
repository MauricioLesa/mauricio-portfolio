import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';

export const FAKE_SESSION = 'fake-session-value-0123456789';
export const FAKE_CSRF = 'fake-csrf-value-0123456789';

/** How the fake deviates from a correct deployment, one switch per failure a check must catch. */
export interface FakeFaults {
  originAnswersWithoutSecret?: boolean;
  apiCached?: boolean;
  signInCookieWithoutHttpOnly?: boolean;
  csrfNotChecked?: boolean;
  adminNonceRepeated?: boolean;
  adminUnsafeInline?: boolean;
  publicScriptsFromElsewhere?: boolean;
  publicConnectAnywhere?: boolean;
  apiWithoutCsp?: boolean;
  duplicateCsp?: boolean;
}

/** A running fake of the site (CloudFront) and the API's function URL, on two local ports. */
export interface FakeDeployment {
  site: URL;
  origin: URL;
  /** Every Cookie header the function URL received. */
  cookiesSeenByOrigin: string[];
  close(): Promise<void>;
}

const API_HEADERS = {
  'cache-control': 'private, no-store',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};
const PAGE_RULES = "default-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const ADMIN_SCRIPT_HASH = "'sha256-7mu4H06fwDCjmnxxr/xNHyuQC6pLTHr4M2E4jXw5WZs='";
const REPEATED_NONCE = randomBytes(16).toString('base64');

/** Collects the request body as text. */
async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** Starts a server on a free local port. */
async function listen(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<{ server: Server; url: URL }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`) };
}

/** Starts the fake; a correct deployment unless faults say otherwise. */
export async function startFakeDeployment(faults: FakeFaults = {}): Promise<FakeDeployment> {
  let signedIn = true;
  let hits = 0;
  const cookiesSeenByOrigin: string[] = [];

  const json = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}): void => {
    const cache = faults.apiCached ? { 'x-cache': 'Hit from cloudfront' } : { 'x-cache': 'Miss from cloudfront' };
    const csp = faults.apiWithoutCsp ? { 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" } : {};
    response.writeHead(status, { 'content-type': 'application/json', ...API_HEADERS, ...csp, ...cache, ...headers });
    response.end(JSON.stringify(body));
  };

  const api = async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> => {
    const cookie = request.headers.cookie ?? '';
    const bearer = request.headers.authorization?.startsWith('Bearer ') ?? false;
    const hasSession = signedIn && cookie.includes(`__Host-session=${FAKE_SESSION}`);
    const path = url.pathname;
    if (path === '/api/health') return json(response, 200, { status: 'ok', commit: 'abc1234' });
    if (path === '/api/auth/login') {
      if ([...url.searchParams.keys()].some((key) => key !== 'returnTo')) return json(response, 400, { error: 'invalid_query' });
      const cookieLine = `__Host-signin=x; Path=/; Secure; SameSite=Lax${faults.signInCookieWithoutHttpOnly ? '' : '; HttpOnly'}`;
      response.writeHead(302, { ...API_HEADERS, location: 'https://auth.example.com/oauth2/authorize?response_type=code&code_challenge_method=S256', 'set-cookie': cookieLine });
      return void response.end();
    }
    if (path === '/api/auth/callback') {
      if ((url.searchParams.get('state') ?? '').length !== 43) return json(response, 400, { error: 'invalid_query' });
      response.writeHead(302, { ...API_HEADERS, location: '/admin/signed-out?reason=signin_failed' });
      return void response.end();
    }
    if (path.startsWith('/api/mcp/')) {
      if (cookie) return json(response, 400, { error: 'bad_request' });
      return json(response, 401, { error: 'unauthorized' });
    }
    if (bearer) return json(response, 400, { error: 'bad_request' });
    if (!hasSession) return json(response, path === '/api/v1/no-such-route' ? 404 : 401, { error: path === '/api/v1/no-such-route' ? 'not_found' : 'unauthorized' });
    if (request.method === 'POST') {
      const csrfOk = request.headers['x-csrf-token'] === FAKE_CSRF && request.headers.origin === url.origin;
      if (!csrfOk && !faults.csrfNotChecked) return json(response, 403, { error: 'forbidden' });
      const body = await bodyOf(request);
      if (path === '/api/v1/placeholder/echo') return json(response, 200, { bytes: Buffer.byteLength(body), bearerReceived: false });
      if (path === '/api/auth/logout') {
        signedIn = false;
        return json(response, 200, { logoutUrl: 'https://auth.example.com/logout' }, {
          'set-cookie': ['__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0', '__Host-csrf=; Path=/; Secure; SameSite=Lax; Max-Age=0'],
        });
      }
    }
    if (path === '/api/auth/session') return json(response, 200, { user: { email: 'admin@example.com' }, role: 'admin', expiresAt: new Date().toISOString() });
    if (path === '/api/v1/placeholder') return json(response, 200, { message: 'placeholder', bearerReceived: false });
    return json(response, 404, { error: 'not_found' });
  };

  const site = await listen((request, response) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host}`);
    hits += 1;
    if (url.pathname.startsWith('/api/chat')) {
      response.writeHead(400, { 'content-type': 'application/json' });
      return void response.end(JSON.stringify({ code: 'invalid_request', message: 'Body must be JSON' }));
    }
    if (url.pathname.startsWith('/api/')) return void api(request, response, url);
    if (url.pathname === '/sitemap.xml' || url.pathname === '/robots.txt') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      return void response.end(`${url.origin}/\n${url.origin}/projects\n`);
    }
    const admin = url.pathname.startsWith('/admin');
    const nonce = faults.adminNonceRepeated ? REPEATED_NONCE : randomBytes(16).toString('base64');
    const scripts = admin
      ? `script-src 'self' 'nonce-${nonce}' ${ADMIN_SCRIPT_HASH}${faults.adminUnsafeInline ? " 'unsafe-inline'" : ''}`
      : `script-src 'self' 'unsafe-inline'${faults.publicScriptsFromElsewhere ? ' https://cdn.example.com' : ''}`;
    const connect = `connect-src ${faults.publicConnectAnywhere && !admin ? 'https:' : "'self'"}`;
    const policy = `${scripts}; ${connect}; ${PAGE_RULES}`;
    const pageHeaders: Record<string, string | string[]> = {
      'content-type': 'text/html',
      // Two CSP headers reach fetch joined by ", ".
      'content-security-policy': faults.duplicateCsp ? [policy, policy] : policy,
      'x-content-type-options': 'nosniff',
      'x-cache': admin ? 'Miss from cloudfront' : hits > 1 ? 'Hit from cloudfront' : 'Miss from cloudfront',
      ...(admin ? { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' } : {}),
    };
    response.writeHead(200, pageHeaders);
    response.end('<!doctype html><title>page</title>');
  });

  const origin = await listen((request, response) => {
    cookiesSeenByOrigin.push(request.headers.cookie ?? '');
    if (!faults.originAnswersWithoutSecret && request.headers['x-origin-secret'] !== 'the-real-secret') {
      response.writeHead(403, { 'content-type': 'application/json' });
      return void response.end(JSON.stringify({ error: 'forbidden' }));
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: 'ok', commit: 'abc1234' }));
  });

  return {
    site: site.url,
    origin: origin.url,
    cookiesSeenByOrigin,
    close: async () => {
      await Promise.all([site.server, origin.server].map((server) => new Promise((resolve) => server.close(resolve))));
    },
  };
}
