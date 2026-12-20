import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from '@/server/config';
import { buildAbsoluteUrl, getSiteUrl } from '@/server/site-url';

describe('getSiteUrl', () => {
  it('uses NEXT_PUBLIC_SITE_URL without a trailing slash', () => {
    expect(getSiteUrl(parseConfig({ AWS_MODE: 'real', NEXT_PUBLIC_SITE_URL: 'https://d123.cloudfront.net/' }))).toBe(
      'https://d123.cloudfront.net',
    );
  });

  it('falls back to the local server in fake mode, and to nothing in real mode', () => {
    const logger = { warn: vi.fn() };
    expect(getSiteUrl(parseConfig({}), logger)).toBe('http://localhost:3000');
    expect(getSiteUrl(parseConfig({ AWS_MODE: 'real' }), logger)).toBeUndefined();
  });

  it('warns once when a real deployment has no site URL', () => {
    const logger = { warn: vi.fn() };
    getSiteUrl(parseConfig({ AWS_MODE: 'real' }), logger);
    getSiteUrl(parseConfig({ AWS_MODE: 'real' }), logger);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('seo.site_url_missing', expect.any(Object));
  });

  it("doesn't warn when the site URL is set or in fake mode", () => {
    const logger = { warn: vi.fn() };
    getSiteUrl(parseConfig({ AWS_MODE: 'real', NEXT_PUBLIC_SITE_URL: 'https://d123.cloudfront.net' }), logger);
    getSiteUrl(parseConfig({}), logger);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe('buildAbsoluteUrl', () => {
  const site = 'https://d123.cloudfront.net';

  it('joins the site URL and a path, with no trailing slash for the home page', () => {
    expect(buildAbsoluteUrl(site, '/')).toBe(site);
    expect(buildAbsoluteUrl(site, '/projects/alpha')).toBe(`${site}/projects/alpha`);
  });

  it('is undefined without a site URL', () => {
    expect(buildAbsoluteUrl(undefined, '/about')).toBeUndefined();
  });
});
