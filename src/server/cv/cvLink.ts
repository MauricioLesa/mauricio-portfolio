import 'server-only';
import { randomBytes } from 'node:crypto';
import { getConfig } from '../config';
import { getCounters, type Counters } from '../limits/counters';
import { checkAndCountRate } from '../limits/rateLimit';
import { epochSeconds, HOUR_S } from '../limits/time';
import { getCvGrants, type CvGrants } from './grants';
import { presignCv } from './presign';

// T052: "Download CV" issues a grant that works for 5 minutes (FR-009); following it gets a fresh
// 60-second S3 link each time. Expired links end on /cv/link-expired (FR-010), and more than
// RATE_LIMIT_CV_PER_HOUR grants (default 10) per visitor per hour end on /cv/too-many-requests (FR-032).

/** How long a grant can be followed. */
export const CV_GRANT_VALID_S = 5 * 60;
/** How long the item stays in the table after that; only the DynamoDB TTL uses it. */
const GRANT_KEEP_AFTER_EXPIRY_S = HOUR_S;

const GRANT_ID_BYTES = 16;
/** The grant ID's shape (hex of GRANT_ID_BYTES random bytes), validated by /api/cv/file/{grantId}. */
export const GRANT_ID_PATTERN = new RegExp(`^[0-9a-f]{${GRANT_ID_BYTES * 2}}$`);

export interface CvDeps {
  counters: Counters;
  grants: CvGrants;
  limitPerHour: number;
  presign: () => Promise<string>;
  now: () => Date;
}

export function getCvDeps(): CvDeps {
  return {
    counters: getCounters(),
    grants: getCvGrants(),
    limitPerHour: getConfig().RATE_LIMIT_CV_PER_HOUR,
    presign: () => presignCv(),
    now: () => new Date(),
  };
}

export type IssueResult = { ok: true; grantId: string } | { ok: false; reason: 'rate_limited'; retryAfterSeconds: number };

export async function issueCvLink(visitorHash: string, deps: CvDeps = getCvDeps()): Promise<IssueResult> {
  const now = deps.now();
  const rate = await checkAndCountRate(deps.counters, 'cv', visitorHash, { limitPerHour: deps.limitPerHour, now });
  if (!rate.allowed) return { ok: false, reason: 'rate_limited', retryAfterSeconds: rate.retryAfterSeconds };

  const grantId = randomBytes(GRANT_ID_BYTES).toString('hex');
  const expiresAt = new Date(now.getTime() + CV_GRANT_VALID_S * 1000);
  await deps.grants.put({
    grantId,
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    visitorHash,
    // resolveCvGrant checks expiresAt, so it doesn't matter that DynamoDB deletes late.
    ttl: epochSeconds(expiresAt) + GRANT_KEEP_AFTER_EXPIRY_S,
  });
  return { ok: true, grantId };
}

export type ResolveResult = { ok: true; url: string } | { ok: false; reason: 'expired' | 'not_found' };

/** Expects a well-formed ID: the route validates it with zod (GRANT_ID_PATTERN) before calling. */
export async function resolveCvGrant(grantId: string, deps: CvDeps = getCvDeps()): Promise<ResolveResult> {
  const grant = await deps.grants.get(grantId);
  if (!grant) return { ok: false, reason: 'not_found' };
  if (deps.now().getTime() >= Date.parse(grant.expiresAt)) return { ok: false, reason: 'expired' };
  return { ok: true, url: await deps.presign() };
}
