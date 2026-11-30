// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

// The route decides on AWS_MODE per request, so the config is mocked per test.
const mode = vi.hoisted(() => ({ value: 'fake' as 'fake' | 'real' }));
vi.mock('@/server/config', async (importActual) => {
  const actual = await importActual<typeof import('@/server/config')>();
  return { ...actual, getConfig: () => actual.parseConfig({ AWS_MODE: mode.value }) };
});

// connection() needs a Next.js request scope; that the route is dynamic is checked by the build
// output (ƒ /api/cv/test-fixture) and the e2e download test.
vi.mock('next/server', () => ({ connection: async () => {} }));

const { GET } = await import('@/app/api/cv/test-fixture/route');

describe('GET /api/cv/test-fixture', () => {
  it('serves a PDF attachment named cv.pdf in fake mode', async () => {
    mode.value = 'fake';
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="cv.pdf"');
    const body = new TextDecoder().decode(await res.arrayBuffer());
    expect(body.startsWith('%PDF-1.4')).toBe(true);
    expect(body.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('is a 404 in real mode, so no test file is served in production', async () => {
    mode.value = 'real';
    const res = await GET();
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).not.toBe('application/pdf');
  });
});
