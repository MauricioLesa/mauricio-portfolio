// T048: the Cache-Control CloudFront follows for pages (infra/lib/portfolio-stack.ts uses the
// origin's header). Shared by next.config.ts and its e2e test.

const DAY_S = 24 * 60 * 60;
const WEEK_S = 7 * DAY_S;

/** Cached for a day at the CDN, then served stale for up to a week while it refreshes. */
export const PAGE_CACHE_CONTROL = `public, s-maxage=${DAY_S}, stale-while-revalidate=${WEEK_S}`;

/**
 * The CV PDF (public/cv.pdf): a day at the CDN like a page, but browsers revalidate every time.
 * Pages get no max-age, so a browser may guess a lifetime from Last-Modified, and the Lambda zip
 * dates every file 1980-01-01: without max-age=0 a visitor could keep an old CV for years.
 */
export const CV_PDF_CACHE_CONTROL = `public, max-age=0, must-revalidate, s-maxage=${DAY_S}`;

/** API responses depend on the request (limits, streaming answers), so they are never cached. */
export const API_CACHE_CONTROL = 'no-store';

/** The admin pages (T062): per visitor, so neither the CDN nor the browser keeps them. */
export const ADMIN_CACHE_CONTROL = 'private, no-store';

/** The Evals page (T100) shows the latest recorded run, so the CDN keeps it for 5 minutes only. */
export const EVALS_CACHE_CONTROL = 'public, s-maxage=300';
