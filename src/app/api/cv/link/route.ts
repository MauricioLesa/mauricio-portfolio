import { unstable_rethrow } from 'next/navigation';
import { redirectTo, unavailable } from '@/app/api/cv/responses';
import { issueCvLink } from '@/server/cv/cvLink';
import { visitorHashFrom } from '@/server/limits/visitor';
import { log } from '@/server/log';
import { CV_PAGES } from '@/shared/cv';

// T053: GET /api/cv/link, the target of "Download CV". A plain link and redirects, so the
// download works without JavaScript. Reading the request headers makes it run per request.
// 303 (contracts/http-api.md): this GET has a side effect (it issues a grant), and 303 says
// "the result is elsewhere, fetch it with GET", never a repeat of this request.

export async function GET(req: Request) {
  let result: Awaited<ReturnType<typeof issueCvLink>>;
  try {
    result = await issueCvLink(await visitorHashFrom(req.headers));
  } catch (error) {
    // At build time, reading the headers throws Next.js's "bail out of prerendering" signal,
    // which must reach Next.js so the route stays per-request instead of becoming this 503.
    unstable_rethrow(error);
    // No secret (SSM) or no table (DynamoDB): no rate limit, so no link either.
    log.error('cv.link_failed', { error });
    return unavailable();
  }

  if (!result.ok) {
    log.info('cv.rate_limited');
    return redirectTo(CV_PAGES.tooManyRequests, 303, { 'Retry-After': String(result.retryAfterSeconds) });
  }
  return redirectTo(`/api/cv/file/${result.grantId}`, 303);
}
