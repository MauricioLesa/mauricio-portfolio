import { describe, expect, it } from 'vitest';
import { clientLocationFromHeaders, parseViewerAddress } from '../../../../src/auth/adapters/inbound/http/client-location-headers.js';
import { UNKNOWN_LOCATION } from '../../../../src/auth/domain/client-location.js';

/** Location from a set of lowercase header names and values. */
function locationOf(headers: Record<string, string>) {
  return clientLocationFromHeaders((name) => headers[name]);
}

describe('CloudFront viewer headers', () => {
  it('reads the IP without the port, IPv4 and IPv6', () => {
    expect(parseViewerAddress('198.51.100.10:46532')).toBe('198.51.100.10');
    expect(parseViewerAddress('2001:db8::1:443')).toBe('2001:db8::1');
    expect(parseViewerAddress('[2001:db8::1]:443')).toBe('2001:db8::1');
  });

  it.each([
    '198.51.100.10',
    '198.51.100.10:',
    '198.51.100.10:port',
    '999.1.1.1:443',
    'example.com:443',
    '198.51.100.10:1, 203.0.113.5:2',
    `${'1'.repeat(600)}:1`,
  ])('treats a malformed address %s as unknown', (value) => {
    expect(parseViewerAddress(value)).toBeNull();
  });

  it('reads country, region and a percent-encoded city', () => {
    expect(
      locationOf({
        'cloudfront-viewer-address': '203.0.113.7:5000',
        'cloudfront-viewer-country': 'BO',
        'cloudfront-viewer-country-region': 'C',
        'cloudfront-viewer-city': 'Santa%20Cruz%20de%20la%20Sierra',
      }),
    ).toStrictEqual({ ip: '203.0.113.7', country: 'BO', region: 'C', city: 'Santa Cruz de la Sierra' });
    expect(locationOf({ 'cloudfront-viewer-city': 'S%C3%A3o%20Paulo' }).city).toBe('São Paulo');
  });

  it('drops malformed or oversized values one by one', () => {
    expect(
      locationOf({
        'cloudfront-viewer-address': '203.0.113.7:5000',
        'cloudfront-viewer-country': 'bo',
        'cloudfront-viewer-country-region': 'TOOLONG',
        'cloudfront-viewer-city': '<script>',
      }),
    ).toStrictEqual({ ip: '203.0.113.7', country: null, region: null, city: null });
    expect(locationOf({ 'cloudfront-viewer-city': 'A'.repeat(101) }).city).toBeNull();
    expect(locationOf({ 'cloudfront-viewer-city': '%E0%A4%A' }).city).toBeNull();
  });

  it('ignores X-Forwarded-For and other client-settable headers', () => {
    expect(locationOf({ 'x-forwarded-for': '203.0.113.7', 'x-real-ip': '203.0.113.7', 'cf-connecting-ip': '203.0.113.7' })).toBe(UNKNOWN_LOCATION);
  });
});
