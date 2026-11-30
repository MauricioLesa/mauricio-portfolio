// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

// Its own file because the secrets are mocked to fail here (vi.mock is per file).
vi.mock('@/server/secrets', async (importActual) => ({
  ...(await importActual<typeof import('@/server/secrets')>()),
  getSecrets: () => ({ getVisitorHashSecret: () => Promise.reject(new Error('ThrottlingException')) }),
}));

const { GET } = await import('@/app/api/cv/link/route');

describe('GET /api/cv/link without the visitor-hash secret', () => {
  it('answers 503, not cached, and issues no link', async () => {
    const res = await GET(new Request('http://localhost/api/cv/link'));
    expect(res.status).toBe(503);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
