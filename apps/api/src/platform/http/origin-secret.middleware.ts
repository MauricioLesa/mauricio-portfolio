import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ErrorBody } from './error.filter.js';

/** The header CloudFront adds to every request to the API origin (infra/lib/portfolio-stack.ts sends it). */
export const ORIGIN_SECRET_HEADER = 'x-origin-secret';

/** SHA-256 of a value, so values of any length compare in constant time. */
function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/** True when the header equals one of the accepted secrets; every secret is compared, in constant time. */
export function originSecretMatches(header: string | string[] | undefined, secrets: readonly string[]): boolean {
  if (typeof header !== 'string') return false;
  const actual = digest(header);
  let matched = false;
  for (const secret of secrets) matched = timingSafeEqual(actual, digest(secret)) || matched;
  return matched;
}

/**
 * Express middleware that answers 403 to any request without the origin secret, before the body is
 * read or any route runs (FR-011, SR-16). With no secrets configured (off Lambda) it lets every request through.
 */
export function createOriginSecretCheck(secrets: readonly string[] | undefined) {
  return (request: IncomingMessage, response: ServerResponse, next: () => void): void => {
    if (secrets === undefined || originSecretMatches(request.headers[ORIGIN_SECRET_HEADER], secrets)) {
      next();
      return;
    }
    const body: ErrorBody = { error: 'forbidden' };
    response.statusCode = 403;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.end(JSON.stringify(body));
  };
}
