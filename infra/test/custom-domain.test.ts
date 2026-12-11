import { describe, expect, it } from 'vitest';
import { parseCustomDomain, resolveSiteUrl } from '../lib/custom-domain';

const ZONE = 'Z0123456789ABCDEFGHIJ';

describe('parseCustomDomain', () => {
  it('is undefined when neither setting is given', () => {
    expect(parseCustomDomain({})).toBeUndefined();
  });

  it('returns the lowercased apex and the zone', () => {
    expect(parseCustomDomain({ domainName: 'Example.com', hostedZoneId: ZONE })).toEqual({
      domainName: 'example.com',
      hostedZoneId: ZONE,
    });
  });

  it('accepts multi-label TLDs and hyphens', () => {
    expect(parseCustomDomain({ domainName: 'mauricio-dev.com.ar', hostedZoneId: ZONE })?.domainName).toBe(
      'mauricio-dev.com.ar',
    );
  });

  it('requires both settings together', () => {
    expect(() => parseCustomDomain({ domainName: 'example.com' })).toThrow(/both domainName and hostedZoneId/);
    expect(() => parseCustomDomain({ hostedZoneId: ZONE })).toThrow(/both domainName and hostedZoneId/);
  });

  it('refuses www, a scheme, a path or a bare word', () => {
    expect(() => parseCustomDomain({ domainName: 'www.example.com', hostedZoneId: ZONE })).toThrow(/apex/);
    for (const bad of ['https://example.com', 'example.com/', 'example', '-example.com']) {
      expect(() => parseCustomDomain({ domainName: bad, hostedZoneId: ZONE })).toThrow(/bare domain/);
    }
  });

  it('refuses a hosted zone ID that is not one', () => {
    expect(() => parseCustomDomain({ domainName: 'example.com', hostedZoneId: 'example.com' })).toThrow(
      /hostedZoneId must look like/,
    );
  });
});

describe('resolveSiteUrl', () => {
  const domain = { domainName: 'example.com', hostedZoneId: ZONE };

  it('keeps the given URL, or none, without a domain', () => {
    expect(resolveSiteUrl('https://d1234.cloudfront.net', undefined)).toBe('https://d1234.cloudfront.net');
    expect(resolveSiteUrl(undefined, undefined)).toBeUndefined();
  });

  it('is https://<domain> with a domain, whether or not siteUrl repeats it', () => {
    expect(resolveSiteUrl(undefined, domain)).toBe('https://example.com');
    expect(resolveSiteUrl('https://example.com/', domain)).toBe('https://example.com');
  });

  it('refuses a different siteUrl, such as the old CloudFront address', () => {
    expect(() => resolveSiteUrl('https://d1234.cloudfront.net', domain)).toThrow(/must be https:\/\/example\.com/);
    expect(() => resolveSiteUrl('https://www.example.com', domain)).toThrow(/must be https:\/\/example\.com/);
  });
});
