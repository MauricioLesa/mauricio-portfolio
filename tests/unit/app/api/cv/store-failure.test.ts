// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { CV_PAGES } from '@/shared/cv';

// Its own file because the grant store is mocked to fail here (vi.mock is per file): what the
// routes answer when DynamoDB is down.
vi.mock('@/server/cv/grants', () => ({
  getCvGrants: () => ({
    put: () => Promise.reject(new Error('ProvisionedThroughputExceededException')),
    get: () => Promise.reject(new Error('ProvisionedThroughputExceededException')),
  }),
}));

const { GET: link } = await import('@/app/api/cv/link/route');
const { GET: file } = await import('@/app/api/cv/file/[grantId]/route');

describe('CV routes when the grant store fails', () => {
  it('/api/cv/link answers 503 and issues no link', async () => {
    const res = await link(new Request('http://localhost/api/cv/link'));
    expect(res.status).toBe(503);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('/api/cv/file/{grantId} redirects to /cv/link-expired', async () => {
    const grantId = 'a'.repeat(32);
    const res = await file(new Request(`http://localhost/api/cv/file/${grantId}`), {
      params: Promise.resolve({ grantId }),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(CV_PAGES.linkExpired);
  });
});
