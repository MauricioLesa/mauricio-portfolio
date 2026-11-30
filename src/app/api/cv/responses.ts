import { API_CACHE_CONTROL } from '@/shared/cache';

// The responses the CV routes share. All are per visitor, so none is ever cached.

/**
 * A redirect. The Location may be relative (`/cv/link-expired`): valid in HTTP, and it keeps the
 * viewer on the CloudFront host instead of the Lambda origin's. That is also why this is not
 * Response.redirect(), which only takes absolute URLs.
 */
export function redirectTo(location: string, status: 302 | 303, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers: { Location: location, 'Cache-Control': API_CACHE_CONTROL, ...headers } });
}

/** When a dependency (SSM, DynamoDB) fails: a plain message, since the viewer followed a link. */
export function unavailable(): Response {
  return new Response('The CV download is unavailable right now. Please try again in a minute.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': API_CACHE_CONTROL },
  });
}
