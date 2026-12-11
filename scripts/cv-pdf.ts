// T122: `npm run cv:pdf` renders content/cv.mdx to private/cv.pdf, the file every deploy uploads
// (DeployCv in infra/lib/portfolio-stack.ts). It OVERWRITES private/cv.pdf. The deploy workflow runs
// it so the CV always comes from the deployed commit; locally it is optional. Needs Chromium
// (`npx playwright install chromium`). NEXT_PUBLIC_SITE_URL, when set, is linked in the header.
// `-- --out <file>` writes elsewhere: CI checks that the CV still fits one page without touching private/.
import { renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createContent } from '../src/server/content';
import { CV_MAX_PAGES, printHtmlToPdf, renderCvHtml } from './cv-pdf-render';

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  const out = path.resolve(values.out ?? path.join('private', 'cv.pdf'));
  const cv = await createContent(path.join(process.cwd(), 'content')).getCv();
  const rawSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  // Same rule as the app's config (src/server/config.ts); the error names the variable, not its value.
  const siteUrl = rawSiteUrl ? z.url().parse(rawSiteUrl, { error: () => 'NEXT_PUBLIC_SITE_URL is not a URL' }) : undefined;

  // Print next to the target and move it into place only once it passes, so a CV that is too long
  // never replaces a good private/cv.pdf.
  const draft = `${out}.draft`;
  try {
    const pages = await printHtmlToPdf(renderCvHtml(cv, siteUrl), draft);
    if (pages < 1) {
      throw new Error('The CV PDF has no pages; the render failed.');
    }
    if (pages > CV_MAX_PAGES) {
      throw new Error(`The CV has ${pages} pages, more than ${CV_MAX_PAGES}; shorten content/cv.mdx.`);
    }
    renameSync(draft, out);
  } finally {
    rmSync(draft, { force: true });
  }
  console.log(`cv:pdf wrote ${path.relative(process.cwd(), out)} (CV version ${cv.pdfVersion}).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
