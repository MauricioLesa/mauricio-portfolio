import { describe, expect, it } from 'vitest';
import { findWrongCanonicals, hasAnyCanonical } from '../../../scripts/site-url-check';

const page = (file: string, canonical?: string) => ({
  file,
  html: `<head><title>x</title>${canonical ? `<link rel="canonical" href="${canonical}"/>` : ''}</head>`,
});

describe('findWrongCanonicals', () => {
  it('flags pages built without a site URL (canonical on localhost)', () => {
    expect(findWrongCanonicals([page('about.html', 'http://localhost:3000/about'), page('cv.html', 'http://0.0.0.0:3000/cv')])).toEqual([
      'about.html: http://localhost:3000/about',
      'cv.html: http://0.0.0.0:3000/cv',
    ]);
  });

  it('flags a canonical on another origin than the site URL being deployed', () => {
    const pages = [page('about.html', 'https://d123.cloudfront.net/about')];
    expect(findWrongCanonicals(pages, 'https://example.com')).toEqual(['about.html: https://d123.cloudfront.net/about']);
    expect(findWrongCanonicals(pages, 'https://d123.cloudfront.net/')).toEqual([]);
  });

  it('passes public canonicals and pages without one', () => {
    expect(findWrongCanonicals([page('index.html', 'https://example.com'), page('_not-found.html')])).toEqual([]);
  });
});

describe('hasAnyCanonical', () => {
  it('is false when no page has a canonical URL, so the guard cannot pass by finding nothing', () => {
    expect(hasAnyCanonical([page('_not-found.html')])).toBe(false);
    expect(hasAnyCanonical([page('_not-found.html'), page('index.html', 'https://example.com')])).toBe(true);
  });
});
