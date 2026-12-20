import { isIP } from 'node:net';
import { type ClientLocation, UNKNOWN_LOCATION } from '../../../domain/client-location.js';

/**
 * The CloudFront viewer headers the site stack's origin request policy forwards to the API. Only these are
 * read: X-Forwarded-For and the like can be set by the client and are never used.
 */
export const VIEWER_HEADERS = {
  address: 'cloudfront-viewer-address',
  country: 'cloudfront-viewer-country',
  region: 'cloudfront-viewer-country-region',
  city: 'cloudfront-viewer-city',
} as const;

/** Longest stored city name; CloudFront gives no limit. */
export const MAX_CITY_LENGTH = 100;
/** Longest header value read at all, before any parsing. */
const MAX_HEADER_LENGTH = 512;

/** `ip:port` (IPv4 or IPv6, an IPv6 address optionally in brackets) → the IP, or null. */
export function parseViewerAddress(value: string | undefined): string | null {
  if (value === undefined || value.length > MAX_HEADER_LENGTH) return null;
  const portStart = value.lastIndexOf(':');
  if (portStart <= 0 || !/^\d{1,5}$/.test(value.slice(portStart + 1))) return null;
  let ip = value.slice(0, portStart);
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  return isIP(ip) === 0 ? null : ip;
}

/** ISO 3166-1 alpha-2, e.g. `BO`. */
function parseCountry(value: string | undefined): string | null {
  return value !== undefined && /^[A-Z]{2}$/.test(value) ? value : null;
}

/** The subdivision part of ISO 3166-2, up to three letters or digits, e.g. `C`. */
function parseRegion(value: string | undefined): string | null {
  return value !== undefined && /^[A-Z0-9]{1,3}$/.test(value) ? value : null;
}

/** A city name; CloudFront percent-encodes non-ASCII characters. Letters, marks, spaces and `.'-` only. */
function parseCity(value: string | undefined): string | null {
  if (value === undefined || value.length > MAX_HEADER_LENGTH) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  decoded = decoded.normalize('NFC').trim();
  return decoded.length > 0 && decoded.length <= MAX_CITY_LENGTH && /^[\p{L}\p{M} .'-]+$/u.test(decoded) ? decoded : null;
}

/** The client's location from CloudFront's viewer headers; anything missing or malformed is null. */
export function clientLocationFromHeaders(read: (name: string) => string | undefined): ClientLocation {
  const location = {
    ip: parseViewerAddress(read(VIEWER_HEADERS.address)),
    country: parseCountry(read(VIEWER_HEADERS.country)),
    region: parseRegion(read(VIEWER_HEADERS.region)),
    city: parseCity(read(VIEWER_HEADERS.city)),
  };
  return Object.values(location).every((part) => part === null) ? UNKNOWN_LOCATION : location;
}
