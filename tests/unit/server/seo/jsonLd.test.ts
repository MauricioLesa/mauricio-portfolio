import { describe, expect, it } from 'vitest';
import {
  buildBreadcrumbJsonLd,
  buildCaseStudyGraph,
  buildCaseStudyJsonLd,
  buildJsonLdGraph,
  buildPersonJsonLd,
  buildProfilePageJsonLd,
  serializeJsonLd,
  buildWebsiteJsonLd,
} from '@/server/seo/jsonLd';
import { OWNER_PROFILES } from '@/shared/profile-links';

const SITE = 'https://d123.cloudfront.net';
const cv = {
  name: 'Mauricio Leaño Salles',
  alternateNames: ['Mauricio Leaño', 'Mauricio Leano'],
  headline: 'Software Engineer · Full-Stack and Applied AI',
};

describe('serializeJsonLd', () => {
  it('cannot close the script element or open a comment, whatever the content says', () => {
    const data = { name: '</script><script>alert(1)</script>', note: '<!-- & -->' };
    const html = serializeJsonLd(data);
    expect(html).not.toMatch(/[<>&]/);
    expect(JSON.parse(html)).toEqual(data);
  });

  it('escapes the line and paragraph separators, which end a line in some parsers', () => {
    const data = { text: 'a\u2028b\u2029c' };
    const html = serializeJsonLd(data);
    expect(html).not.toMatch(/[\u2028\u2029]/);
    expect(JSON.parse(html)).toEqual(data);
  });
});

describe('buildPersonJsonLd', () => {
  it('names the person with every spelling, the headline as job title, the site as URL and the profiles as sameAs', () => {
    expect(buildPersonJsonLd(cv, SITE)).toEqual({
      '@type': 'Person',
      name: 'Mauricio Leaño Salles',
      alternateName: ['Mauricio Leaño', 'Mauricio Leano'],
      jobTitle: cv.headline,
      url: SITE,
      sameAs: OWNER_PROFILES.map((profile) => profile.href),
    });
  });

  it('leaves out the alternate names and URL when they are unknown', () => {
    const person = JSON.parse(serializeJsonLd(buildPersonJsonLd({ name: 'A', headline: 'B' }, undefined)));
    expect(person).not.toHaveProperty('alternateName');
    expect(person).not.toHaveProperty('url');
  });
});

describe('page nodes', () => {
  const person = buildPersonJsonLd(cv, SITE);

  it('a profile page has the person as its main entity', () => {
    expect(buildProfilePageJsonLd(person, SITE, '/about')).toEqual({
      '@type': 'ProfilePage',
      url: `${SITE}/about`,
      mainEntity: person,
    });
  });

  it('the website node carries the site name', () => {
    expect(buildWebsiteJsonLd('Mauricio Leaño Salles', SITE)).toEqual({ '@type': 'WebSite', name: 'Mauricio Leaño Salles', url: SITE });
  });

  const project = {
    title: 'Alpha',
    summary: 'What alpha does.',
    publishedAt: '2026-11-24',
    stack: ['Next.js', 'AWS'],
  };

  it('a case study is an article by the person', () => {
    expect(buildCaseStudyJsonLd(project, person, SITE, '/projects/alpha')).toEqual({
      '@type': 'Article',
      headline: 'Alpha',
      description: 'What alpha does.',
      datePublished: '2026-11-24',
      author: person,
      keywords: 'Next.js, AWS',
      url: `${SITE}/projects/alpha`,
      mainEntityOfPage: `${SITE}/projects/alpha`,
    });
  });

  it('a breadcrumb list numbers its items from 1, with absolute URLs', () => {
    expect(
      buildBreadcrumbJsonLd(
        [
          { name: 'Home', path: '/' },
          { name: 'Projects', path: '/projects' },
        ],
        SITE,
      ),
    ).toEqual({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE },
        { '@type': 'ListItem', position: 2, name: 'Projects', item: `${SITE}/projects` },
      ],
    });
  });

  it('a case study graph has the article and breadcrumbs ending at the case study', () => {
    const graph = buildCaseStudyGraph(project, person, SITE, '/projects/alpha', [{ name: 'Home', path: '/' }]);
    expect(graph['@graph']).toEqual([
      buildCaseStudyJsonLd(project, person, SITE, '/projects/alpha'),
      buildBreadcrumbJsonLd(
        [
          { name: 'Home', path: '/' },
          { name: 'Alpha', path: '/projects/alpha' },
        ],
        SITE,
      ),
    ]);
  });

  it('a graph puts the nodes under one schema.org context', () => {
    expect(buildJsonLdGraph(person)).toEqual({ '@context': 'https://schema.org', '@graph': [person] });
  });
});
