import { describe, expect, it } from 'vitest';
import { CV_GRANT_VALID_S, issueCvLink, resolveCvGrant, type CvDeps } from '@/server/cv/cvLink';
import { memoryCvGrants } from '@/server/cv/grants';
import { memoryCounters } from '@/server/limits/counters';

const PRESIGNED = 'https://bucket.s3.us-east-2.amazonaws.com/cv/cv.pdf?X-Amz-Signature=abc';

/** Memory stores and a clock the test moves by hand. */
function deps(start = '2026-11-29T14:00:00Z') {
  let now = new Date(start);
  const d: CvDeps = {
    counters: memoryCounters(),
    grants: memoryCvGrants(),
    limitPerHour: 10,
    presign: async () => PRESIGNED,
    now: () => now,
  };
  const advance = (seconds: number) => {
    now = new Date(now.getTime() + seconds * 1000);
  };
  return { d, advance };
}

async function issued(d: CvDeps, visitorHash = 'v1') {
  const result = await issueCvLink(visitorHash, d);
  if (!result.ok) throw new Error('expected a grant');
  return result.grantId;
}

describe('issueCvLink', () => {
  it('stores CVGRANT#<grantId> with expiresAt = now + 5 min and ttl = expiresAt + 1 h', async () => {
    const { d } = deps();
    const grantId = await issued(d, 'visitor-hash');
    expect(grantId).toMatch(/^[0-9a-f]{32}$/);
    expect(CV_GRANT_VALID_S).toBe(300);
    expect(await d.grants.get(grantId)).toEqual({
      grantId,
      issuedAt: '2026-11-29T14:00:00.000Z',
      expiresAt: '2026-11-29T14:05:00.000Z',
      visitorHash: 'visitor-hash',
      ttl: Date.parse('2026-11-29T15:05:00Z') / 1000,
    });
  });

  it('issues a different ID each time', async () => {
    const { d } = deps();
    expect(await issued(d)).not.toBe(await issued(d));
  });

  it('returns rate_limited for the 11th request in an hour, with the time to the next hour', async () => {
    const { d, advance } = deps('2026-11-29T14:00:00Z');
    for (let i = 0; i < 10; i++) await issued(d);
    advance(30 * 60);
    expect(await issueCvLink('v1', d)).toEqual({ ok: false, reason: 'rate_limited', retryAfterSeconds: 30 * 60 });
    expect(await issueCvLink('v2', d)).toMatchObject({ ok: true }); // another visitor
  });
});

describe('resolveCvGrant', () => {
  it('returns ok with a presigned URL while the grant is valid, also on repeated use', async () => {
    const { d, advance } = deps();
    const grantId = await issued(d);
    expect(await resolveCvGrant(grantId, d)).toEqual({ ok: true, url: PRESIGNED });
    advance(CV_GRANT_VALID_S - 1);
    expect(await resolveCvGrant(grantId, d)).toEqual({ ok: true, url: PRESIGNED });
  });

  it('returns expired at now + 5 min + 1 s, checked against expiresAt rather than the TTL', async () => {
    const { d, advance } = deps();
    const grantId = await issued(d);
    advance(CV_GRANT_VALID_S + 1);
    // The item is still stored (its TTL is an hour later), yet the grant is expired.
    expect(await d.grants.get(grantId)).not.toBeNull();
    expect(await resolveCvGrant(grantId, d)).toEqual({ ok: false, reason: 'expired' });
  });

  // Malformed IDs are rejected by the route's zod check before this is called (routes.test.ts).
  it('returns not_found for an unknown ID', async () => {
    const { d } = deps();
    expect(await resolveCvGrant('0'.repeat(32), d)).toEqual({ ok: false, reason: 'not_found' });
  });
});
