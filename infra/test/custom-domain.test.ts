import { describe, expect, it } from 'vitest';
import { parseCustomDomain, deriveSiteUrl } from '../lib/custom-domain';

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

describe('deriveSiteUrl', () => {
  const domain = { domainName: 'example.com', hostedZoneId: ZONE };

  it('keeps the given URL, or none, without a domain', () => {
    expect(deriveSiteUrl('https://d1234.cloudfront.net', undefined)).toBe('https://d1234.cloudfront.net');
    expect(deriveSiteUrl(undefined, undefined)).toBeUndefined();
  });

  it('is https://<domain> with a domain, whether or not siteUrl repeats it', () => {
    expect(deriveSiteUrl(undefined, domain)).toBe('https://example.com');
    expect(deriveSiteUrl('https://example.com/', domain)).toBe('https://example.com');
  });

  it('refuses a different siteUrl, such as the old CloudFront address', () => {
    expect(() => deriveSiteUrl('https://d1234.cloudfront.net', domain)).toThrow(/must be https:\/\/example\.com/);
    expect(() => deriveSiteUrl('https://www.example.com', domain)).toThrow(/must be https:\/\/example\.com/);
  });
});
