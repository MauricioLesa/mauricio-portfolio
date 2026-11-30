// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as link } from '@/app/api/cv/link/route';
import { GET as file } from '@/app/api/cv/file/[grantId]/route';
import { FAKE_CV_URL } from '@/server/cv/presign';
import { CV_PAGES } from '@/shared/cv';

// AWS_MODE=fake (vitest.config.ts): memory counters and grants, the fake secret, and the
// test-fixture URL instead of S3. Each test uses its own viewer IP, so their rate limits don't mix.

const linkFrom = (ip: string) =>
  link(new Request('http://localhost/api/cv/link', { headers: { 'cloudfront-viewer-address': `${ip}:443` } }));
const fileFor = (grantId: string) =>
  file(new Request(`http://localhost/api/cv/file/${grantId}`), { params: Promise.resolve({ grantId }) });

async function grantIdFrom(res: Response) {
  const location = res.headers.get('location') ?? '';
  const match = /^\/api\/cv\/file\/([0-9a-f]{32})$/.exec(location);
  if (!match) throw new Error(`unexpected Location ${location}`);
  return match[1]!;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('GET /api/cv/link', () => {
  it('answers 303 to /api/cv/file/{grantId}, not cached', async () => {
    const res = await linkFrom('203.0.113.1');
    expect(res.status).toBe(303);
    expect(await grantIdFrom(res)).toMatch(/^[0-9a-f]{32}$/);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 303 to /cv/too-many-requests on the 11th request in an hour', async () => {
    for (let i = 0; i < 10; i++) expect((await linkFrom('203.0.113.2')).status).toBe(303);
    const limited = await linkFrom('203.0.113.2');
    expect(limited.status).toBe(303);
    expect(limited.headers.get('location')).toBe(CV_PAGES.tooManyRequests);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(limited.headers.get('cache-control')).toBe('no-store');
  });
});

describe('GET /api/cv/file/{grantId}', () => {
  it('answers 302 to the download for a valid grant, also when followed again', async () => {
    const grantId = await grantIdFrom(await linkFrom('203.0.113.3'));
    for (let i = 0; i < 2; i++) {
      const res = await fileFor(grantId);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(FAKE_CV_URL);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('answers 302 to /cv/link-expired once the grant is older than 5 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-29T14:00:00Z'));
    const grantId = await grantIdFrom(await linkFrom('203.0.113.4'));
    vi.setSystemTime(new Date('2026-11-29T14:05:01Z'));
    const res = await fileFor(grantId);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(CV_PAGES.linkExpired);
  });

  it('answers 302 to /cv/link-expired for unknown and malformed IDs', async () => {
    for (const grantId of ['0'.repeat(32), 'A'.repeat(32), 'abc', '<script>', '0'.repeat(33)]) {
      const res = await fileFor(grantId);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(CV_PAGES.linkExpired);
    }
  });
});
