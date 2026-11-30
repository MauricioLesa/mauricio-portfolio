// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { visitorHash } from '@/server/limits/visitor';
import { FAKE_VISITOR_HASH_SECRET } from '@/server/secrets';

// A separate file from chat.test.ts because chat() and the secrets are mocked here (vi.mock is
// per file): this file checks only what the route hands to chat(), so the fake model and the
// spend cap, which chat.test.ts exercises for real, play no part.

const chatInputs: Array<{ visitorHash: string }> = [];
vi.mock('@/server/assistant/chat', () => ({
  chat: vi.fn(async (input: { visitorHash: string }) => {
    chatInputs.push(input);
    return { ok: false, reason: 'rate_limited', retryAfterSeconds: 60 };
  }),
}));

const getVisitorHashSecret = vi.fn<() => Promise<string>>();
vi.mock('@/server/secrets', async (importActual) => ({
  ...(await importActual<typeof import('@/server/secrets')>()),
  getSecrets: () => ({ getVisitorHashSecret }),
}));

const { POST } = await import('@/app/api/chat/route');

function from(headers: Record<string, string>) {
  return new Request('http://localhost/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ message: 'Hi' }),
  });
}

async function hashFor(headers: Record<string, string>) {
  chatInputs.length = 0;
  await POST(from(headers));
  return chatInputs[0]!.visitorHash;
}

describe('POST /api/chat, visitor identity and refusals', () => {
  const now = new Date('2026-11-29T12:00:00Z');
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    getVisitorHashSecret.mockReset().mockResolvedValue(FAKE_VISITOR_HASH_SECRET);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes the HMAC of the CloudFront viewer IP for today, without the port', async () => {
    const hash = await hashFor({ 'cloudfront-viewer-address': '203.0.113.7:1000' });
    expect(hash).toBe(visitorHash('203.0.113.7', now, FAKE_VISITOR_HASH_SECRET));
    expect(await hashFor({ 'cloudfront-viewer-address': '203.0.113.7:2000' })).toBe(hash);
  });

  it('passes a different hash per viewer IP', async () => {
    const a = await hashFor({ 'cloudfront-viewer-address': '203.0.113.7:1000' });
    const b = await hashFor({ 'cloudfront-viewer-address': '203.0.113.8:1000' });
    expect(a).not.toBe(b);
  });

  it('returns the rate-limit answer from chat() as a 429 with Retry-After', async () => {
    const res = await POST(from({}));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
  });

  it('answers 503 assistant_unavailable, without calling chat(), when the secret cannot be read', async () => {
    getVisitorHashSecret.mockRejectedValue(new Error('ThrottlingException'));
    chatInputs.length = 0;
    const res = await POST(from({ 'cloudfront-viewer-address': '203.0.113.7:1000' }));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'assistant_unavailable' });
    expect(chatInputs).toHaveLength(0);
  });
});
