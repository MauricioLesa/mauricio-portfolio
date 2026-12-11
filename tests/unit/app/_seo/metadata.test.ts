import { describe, expect, it } from 'vitest';
import { OG_IMAGE, pageMetadata, rootMetadata, withSiteName } from '@/app/_seo/metadata';

const SITE = 'https://d123.cloudfront.net';
const NAME = 'Mauricio Leaño Salles';

describe('withSiteName', () => {
  it('appends the site name after a middle dot', () => {
    expect(withSiteName('About', NAME)).toBe(`About · ${NAME}`);
  });
});

describe('pageMetadata', () => {
  const about = { path: '/about', title: 'About', description: 'Background, stack and what I am learning now.' };

  it('sets the title, description and a canonical URL relative to metadataBase', () => {
    const metadata = pageMetadata(about, NAME);
    expect(metadata.title).toBe('About');
    expect(metadata.description).toBe(about.description);
    expect(metadata.alternates).toEqual({ canonical: '/about' });
  });

  it('gives Open Graph and Twitter the full title, with the site name, and the preview image', () => {
    const metadata = pageMetadata(about, NAME);
    expect(metadata.openGraph).toMatchObject({
      type: 'website',
      url: '/about',
      title: `About · ${NAME}`,
      description: about.description,
      siteName: NAME,
      locale: 'en_US',
      images: [OG_IMAGE],
    });
    expect(metadata.twitter).toMatchObject({
      card: 'summary_large_image',
      title: `About · ${NAME}`,
      description: about.description,
      images: [OG_IMAGE],
    });
  });

  it('uses an absolute title as written, without the site name', () => {
    const metadata = pageMetadata({ ...about, path: '/', title: { absolute: 'Mauricio Leaño (Leano) · Engineer' } }, NAME);
    expect(metadata.title).toEqual({ absolute: 'Mauricio Leaño (Leano) · Engineer' });
    expect(metadata.openGraph).toMatchObject({ title: 'Mauricio Leaño (Leano) · Engineer' });
  });

  it('marks a dated page as an Open Graph article', () => {
    const metadata = pageMetadata({ ...about, publishedTime: '2026-11-24' }, NAME);
    expect(metadata.openGraph).toMatchObject({ type: 'article', publishedTime: '2026-11-24' });
  });
});

describe('rootMetadata', () => {
  const cv = { name: NAME, headline: 'Software Engineer' };

  it('sets metadataBase from the site URL and the title template from the name', () => {
    const metadata = rootMetadata({ cv, siteUrl: SITE });
    expect(metadata.metadataBase).toEqual(new URL(SITE));
    expect(metadata.title).toEqual({ default: `${NAME} · Software Engineer`, template: `%s · ${NAME}` });
  });

  it('leaves metadataBase out without a site URL', () => {
    expect(rootMetadata({ cv, siteUrl: undefined }).metadataBase).toBeUndefined();
  });

  it('adds the Search Console verification tag only when it is set', () => {
    expect(rootMetadata({ cv, siteUrl: SITE }).verification).toBeUndefined();
    expect(rootMetadata({ cv, siteUrl: SITE, googleSiteVerification: 'abc123' }).verification).toEqual({ google: 'abc123' });
  });
});
