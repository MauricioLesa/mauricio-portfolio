import { randomBytes } from 'node:crypto';
import { type CheckResult, type Fetcher, type Targets, hasErrorBody, parseTargets, report, row, runChecks, send, servedFromCache } from './http-checks';

/** The header CloudFront adds to API requests (infra/lib/api-origin.ts, ORIGIN_SECRET_HEADER). */
const ORIGIN_SECRET_HEADER = 'x-origin-secret';

/**
 * The stage 1 deployed check (T024, T028; research R12, R14): the API answers through CloudFront,
 * `/api/chat` stays on the site, nothing on the API is cached, and the function URL refuses any
 * request without the origin secret.
 */
export function checkApiOrigin({ site, origin }: Targets, fetcher: Fetcher = fetch): Promise<CheckResult[]> {
  return runChecks([
    [
      'health through the site',
      async () => {
        const response = await send(fetcher, site, '/api/health');
        const body = (await response.json().catch(() => undefined)) as Record<string, unknown> | undefined;
        const shapeOk =
          body !== undefined && Object.keys(body).sort().join() === 'commit,status' && body.status === 'ok' && typeof body.commit === 'string';
        return row('health through the site', '200, status and commit only', `${response.status}${shapeOk ? '' : ', other body'}`, response.status === 200 && shapeOk);
      },
    ],
    [
      'API answers are not cached',
      async () => {
        await send(fetcher, site, '/api/health');
        const second = await send(fetcher, site, '/api/health');
        const noStore = /\bno-store\b/.test(second.headers.get('cache-control') ?? '');
        const cached = servedFromCache(second);
        return row('API answers are not cached', 'no-store, X-Cache never Hit', `${noStore ? 'no-store' : 'cacheable'}, ${cached ? 'Hit' : 'not Hit'}`, noStore && !cached);
      },
    ],
    [
      'placeholder through the site, signed out',
      async () => {
        const response = await send(fetcher, site, '/api/v1/placeholder');
        const errorBody = await hasErrorBody(response);
        return row('placeholder through the site, signed out', '401 from the API', `${response.status}${errorBody ? '' : ', other body'}`, response.status === 401 && errorBody);
      },
    ],
    [
      '/api/chat stays on the site',
      async () => {
        // Not JSON, so the site refuses it before any model call; the site's error shape has `code`, the API's has `error`.
        const response = await send(fetcher, site, '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'not json' });
        const body = (await response.json().catch(() => undefined)) as { code?: unknown } | undefined;
        const fromSite = body?.code === 'invalid_request';
        return row('/api/chat stays on the site', '400 from the site', `${response.status}${fromSite ? '' : ', not the site'}`, response.status === 400 && fromSite);
      },
    ],
    [
      'function URL without the secret',
      async () => {
        const response = await send(fetcher, origin, '/api/health');
        return row('function URL without the secret', '403', String(response.status), response.status === 403);
      },
    ],
    [
      'function URL with a wrong secret',
      async () => {
        const response = await send(fetcher, origin, '/api/health', { headers: { [ORIGIN_SECRET_HEADER]: randomBytes(48).toString('base64') } });
        return row('function URL with a wrong secret', '403', String(response.status), response.status === 403);
      },
    ],
    [
      'function URL write without the secret',
      async () => {
        const response = await send(fetcher, origin, '/api/v1/placeholder/echo', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: 'check' }),
        });
        return row('function URL write without the secret', '403', String(response.status), response.status === 403);
      },
    ],
  ]);
}

if (require.main === module) {
  Promise.resolve()
    .then(() => checkApiOrigin(parseTargets(process.argv.slice(2))))
    .then(report, (error: unknown) => {
      console.error(error instanceof Error ? error.message : 'check failed');
      process.exitCode = 1;
    });
}
