import 'server-only';
import { createHmac } from 'node:crypto';
import { getConfig } from '../config';
import { getSecrets } from '../secrets';
import { utcDay } from './time';

// T020: who is asking, for rate limits only. The IP is hashed straight away and never stored or
// logged; the hash rotates at midnight UTC, so it can't follow a visitor from one day to the next.

/** The IP used when no trusted header is present: `next dev` / `next start` on this machine. */
const LOCAL_IP = '127.0.0.1';

/**
 * The viewer's IP. CloudFront sets `CloudFront-Viewer-Address` (`ip:port`, IPv6 without
 * brackets) itself, so a viewer can't spoof it. `X-Forwarded-For` is read only when
 * `trustForwardedFor` is set (fake mode, local dev): CloudFront appends to the viewer's own
 * value, so its first entry is whatever the viewer sent, and trusting it in production would let
 * anyone pick a fresh rate-limit bucket per request.
 */
export function clientIpFrom(headers: Headers, { trustForwardedFor = false } = {}): string {
  const viewer = headers.get('cloudfront-viewer-address')?.trim();
  if (viewer) {
    const bracketed = /^\[([^\]]+)\]/.exec(viewer);
    if (bracketed) return bracketed[1]!;
    // The port follows the last colon, also for IPv6, whose address has colons of its own.
    const port = viewer.lastIndexOf(':');
    return port > 0 ? viewer.slice(0, port) : viewer;
  }
  if (!trustForwardedFor) return LOCAL_IP;
  return headers.get('x-forwarded-for')?.split(',')[0]?.trim() || LOCAL_IP;
}

/** Hex HMAC-SHA256(secret, `ip|yyyy-mm-dd`), the day in UTC. */
export function visitorHash(clientIp: string, now: Date, secret: string): string {
  return createHmac('sha256', secret).update(`${clientIp}|${utcDay(now)}`).digest('hex');
}

/** The visitor hash of a request, with the secret from SSM (or the fake one). */
export async function visitorHashFrom(headers: Headers, now = new Date()): Promise<string> {
  const ip = clientIpFrom(headers, { trustForwardedFor: getConfig().AWS_MODE === 'fake' });
  return visitorHash(ip, now, await getSecrets().getVisitorHashSecret());
}
