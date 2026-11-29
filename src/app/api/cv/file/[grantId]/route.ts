import { z } from 'zod';
import { redirectTo } from '@/app/api/cv/responses';
import { GRANT_ID_PATTERN, resolveCvGrant } from '@/server/cv/cvLink';
import { log } from '@/server/log';
import { CV_PAGES } from '@/shared/cv';

// T054: GET /api/cv/file/{grantId}. A valid grant redirects to a fresh 60-second S3 link (or the
// test fixture in fake mode); anything else ends on the "link expired" page (FR-010), so a
// malformed, unknown and expired link all look the same to the viewer.
// 302 (contracts/http-api.md): a plain temporary redirect to the file, with no side effect.

/** The one place the grant ID is validated, before it reaches the table (constitution II). */
const GrantId = z.string().regex(GRANT_ID_PATTERN);

const EXPIRED_PAGE = CV_PAGES.linkExpired;

export async function GET(_req: Request, ctx: RouteContext<'/api/cv/file/[grantId]'>) {
  const parsed = GrantId.safeParse((await ctx.params).grantId);
  if (!parsed.success) return redirectTo(EXPIRED_PAGE, 302);

  try {
    const grant = await resolveCvGrant(parsed.data);
    return redirectTo(grant.ok ? grant.url : EXPIRED_PAGE, 302);
  } catch (error) {
    // DynamoDB or presigning failed: the expired page offers a new link, the best next step.
    log.error('cv.grant_failed', { error });
    return redirectTo(EXPIRED_PAGE, 302);
  }
}
