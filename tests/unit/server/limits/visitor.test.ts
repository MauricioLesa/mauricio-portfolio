import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { clientIpFrom, visitorHash } from '@/server/limits/visitor';

const SECRET = 'test-secret';
const headers = (init: Record<string, string>) => new Headers(init);

describe('clientIpFrom', () => {
  it('takes the IPv4 address from CloudFront-Viewer-Address and drops the port', () => {
    expect(clientIpFrom(headers({ 'cloudfront-viewer-address': '203.0.113.7:46532' }))).toBe('203.0.113.7');
  });

  it('parses an IPv6 address, bracketed or not', () => {
    expect(clientIpFrom(headers({ 'cloudfront-viewer-address': '[2001:db8::1]:443' }))).toBe('2001:db8::1');
    // CloudFront writes IPv6 without brackets; the port is still after the last colon.
    expect(clientIpFrom(headers({ 'cloudfront-viewer-address': '2001:db8:85a3::8a2e:370:7334:46532' }))).toBe(
      '2001:db8:85a3::8a2e:370:7334',
    );
  });

  it('prefers CloudFront-Viewer-Address, which CloudFront sets itself, over X-Forwarded-For', () => {
    expect(
      clientIpFrom(headers({ 'cloudfront-viewer-address': '203.0.113.7:1', 'x-forwarded-for': '198.51.100.1' })),
    ).toBe('203.0.113.7');
  });

  it('ignores X-Forwarded-For by default (real mode), whose first entry the viewer controls', () => {
    expect(clientIpFrom(headers({ 'x-forwarded-for': '198.51.100.1' }))).toBe('127.0.0.1');
    expect(
      clientIpFrom(headers({ 'cloudfront-viewer-address': '203.0.113.7:1', 'x-forwarded-for': '198.51.100.1' }), {
        trustForwardedFor: false,
      }),
    ).toBe('203.0.113.7');
  });

  it('with trustForwardedFor (fake mode), falls back to the first X-Forwarded-For entry, then 127.0.0.1', () => {
    const trusted = { trustForwardedFor: true };
    expect(clientIpFrom(headers({ 'x-forwarded-for': ' 198.51.100.1 , 10.0.0.1' }), trusted)).toBe('198.51.100.1');
    expect(clientIpFrom(headers({}), trusted)).toBe('127.0.0.1');
    expect(clientIpFrom(headers({ 'cloudfront-viewer-address': '', 'x-forwarded-for': '' }), trusted)).toBe(
      '127.0.0.1',
    );
  });
});

describe('visitorHash', () => {
  const day1 = new Date('2026-11-29T23:59:59Z');
  const day2 = new Date('2026-11-30T00:00:00Z');

  it('is the hex HMAC-SHA256 of "ip|yyyy-mm-dd" (UTC) under the secret', () => {
    const expected = createHmac('sha256', SECRET).update('203.0.113.7|2026-11-29').digest('hex');
    expect(visitorHash('203.0.113.7', day1, SECRET)).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
  });

  it('stays the same within a UTC day and changes at midnight UTC', () => {
    expect(visitorHash('203.0.113.7', new Date('2026-11-29T00:00:00Z'), SECRET)).toBe(
      visitorHash('203.0.113.7', day1, SECRET),
    );
    expect(visitorHash('203.0.113.7', day2, SECRET)).not.toBe(visitorHash('203.0.113.7', day1, SECRET));
  });

  it('differs per IP and per secret', () => {
    const hash = visitorHash('203.0.113.7', day1, SECRET);
    expect(visitorHash('203.0.113.8', day1, SECRET)).not.toBe(hash);
    expect(visitorHash('203.0.113.7', day1, 'other-secret')).not.toBe(hash);
  });
});
