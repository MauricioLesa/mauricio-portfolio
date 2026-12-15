import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CV_MAX_PAGES, countPdfPages, printHtmlToPdf, renderCvHtml } from '../../../scripts/cv-pdf-render';
import { createContent, type Cv } from '../../../src/server/content';
import { GITHUB_PROFILE, LINKEDIN_PROFILE } from '../../../src/shared/profile-links';
import { pdfTextPerFont } from '../helpers/pdf-text';

// T122: `npm run cv:pdf` renders content/cv.mdx to public/cv.pdf, the PDF that deploys ship.
const FIXTURE_ROOT = path.join(process.cwd(), 'tests', 'fixtures', 'content', 'valid', 'content');
const loadFixtureCv = () => createContent(FIXTURE_ROOT).getCv();

// Launching Chromium on a cold CI machine can pass vitest's 5 s default test timeout.
const CHROMIUM_TIMEOUT_MS = 60_000;

describe('renderCvHtml', () => {
  it('ends with the "CV version" footer from pdfVersion', async () => {
    const html = renderCvHtml(await loadFixtureCv());
    expect(html).toMatch(/<footer[^>]*>CV version 2026-11-01<\/footer>/);
  });

  it('shows every section of the CV, with month names and "Present" for a current role', async () => {
    const html = renderCvHtml(await loadFixtureCv());
    for (const text of [
      'Test Person',
      'Full-stack engineer',
      'Santiago, Chile',
      'mailto:test.person@example.com',
      'Engineer | Example Co',
      'Jan 2020 – Present',
      '<p class="role-summary">Built APIs for web applications.</p>',
      'Built things',
      '<div class="group-head">Client A / Modernization</div><ul><li>Migrated pages</li></ul>',
      'TypeScript',
      'BSc Computer Science | Example University',
      '<strong>Thesis (2018–2019)</strong> Studied things.',
    ]) {
      expect(html).toContain(text);
    }
  });

  it('leaves out the MDX body, which is the site summary', async () => {
    expect(renderCvHtml(await loadFixtureCv())).not.toContain('A short bio.');
  });

  it('links LinkedIn then GitHub, shown without scheme and with the ñ decoded', async () => {
    const linkedInText = decodeURI(LINKEDIN_PROFILE.href).replace(/^https:\/\/www\./, '');
    expect(linkedInText).toContain('ñ');
    expect(renderCvHtml(await loadFixtureCv())).toContain(
      `>${linkedInText}</a> | <a href="${GITHUB_PROFILE.href}">${GITHUB_PROFILE.href.replace(/^https:\/\//, '')}</a>`,
    );
  });

  it('adds the site link only when a site URL is given', async () => {
    const cv = await loadFixtureCv();
    expect(renderCvHtml(cv)).not.toContain('example.cloudfront.net');
    expect(renderCvHtml(cv, 'https://example.cloudfront.net')).toContain(
      '<a href="https://example.cloudfront.net">example.cloudfront.net</a>',
    );
  });

  it('escapes HTML in the content', async () => {
    const cv: Cv = { ...(await loadFixtureCv()), headline: '<script>alert(1)</script> & co' };
    const html = renderCvHtml(cv);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; co');
  });
});

describe('printHtmlToPdf', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cv-pdf-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it(
    'writes a one-page PDF with real text, including the version footer',
    async () => {
      const out = path.join(dir, 'nested', 'cv.pdf');
      expect(await printHtmlToPdf(renderCvHtml(await loadFixtureCv()), out)).toBe(CV_MAX_PAGES);

      const pdf = readFileSync(out);
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      const decoded = pdfTextPerFont(pdf);
      expect(decoded.some((text) => text.includes('Test Person'))).toBe(true);
      expect(decoded.some((text) => text.includes('CV version 2026-11-01'))).toBe(true);
    },
    CHROMIUM_TIMEOUT_MS,
  );

  it(
    'counts every page, so a CV that grows past one page is caught',
    async () => {
      const out = path.join(dir, 'two-pages.pdf');
      const html = '<p>one</p><p style="break-before: page">two</p>';
      expect(await printHtmlToPdf(html, out)).toBe(2);
      expect(countPdfPages(readFileSync(out))).toBe(2);
    },
    CHROMIUM_TIMEOUT_MS,
  );
});
