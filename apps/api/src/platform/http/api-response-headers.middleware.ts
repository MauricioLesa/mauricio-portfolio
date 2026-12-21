import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Headers every API response carries, so no response is cached, indexed, leaks a referrer, or runs
 * as a document. The CSP matches the site's API policy (apps/web/src/shared/security-headers.ts).
 */
export const API_RESPONSE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
} as const;

/** Express middleware that sets the API response headers on every response, errors included. */
export function applyApiResponseHeaders(_request: IncomingMessage, response: ServerResponse, next: () => void): void {
  for (const [name, value] of Object.entries(API_RESPONSE_HEADERS)) response.setHeader(name, value);
  next();
}
