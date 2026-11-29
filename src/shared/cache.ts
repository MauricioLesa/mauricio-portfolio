// T048: the Cache-Control CloudFront follows for pages (infra/lib/portfolio-stack.ts uses the
// origin's header). Shared by next.config.ts and its e2e test.

const DAY_S = 24 * 60 * 60;
const WEEK_S = 7 * DAY_S;

/** Cached for a day at the CDN, then served stale for up to a week while it refreshes. */
export const PAGE_CACHE_CONTROL = `public, s-maxage=${DAY_S}, stale-while-revalidate=${WEEK_S}`;

/** API responses depend on the request (limits, streaming answers), so they are never cached. */
export const API_CACHE_CONTROL = 'no-store';

/** The Evals page (T100) shows the latest recorded run, so the CDN keeps it for 5 minutes only. */
export const EVALS_CACHE_CONTROL = 'public, s-maxage=300';
