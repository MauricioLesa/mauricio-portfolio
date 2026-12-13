import 'server-only';
import { getConfig, type Config } from './config';
import { log, type Logger } from './log';

export type WarnLogger = Pick<Logger, 'warn'>;

/**
 * Where a local `next start` listens: the origin for absolute URLs in fake mode (dev, e2e). Port
 * 3000 is Next.js's default and the port playwright.config.ts starts the server on; change both
 * together.
 */
const LOCAL_SITE_URL = 'http://localhost:3000';

/** Loggers already warned: once per process in practice (one logger), and per logger in tests. */
const warnedSiteUrlMissing = new WeakSet<WarnLogger>();

/**
 * The site's origin without a trailing slash, or undefined (logged once as `seo.site_url_missing`).
 * Prerendered pages read it at `npm run build`; robots.txt, the sitemap and Evals read it in Lambda.
 */
export function getSiteUrl(config: Config = getConfig(), logger: WarnLogger = log): string | undefined {
  const url = config.NEXT_PUBLIC_SITE_URL ?? (config.AWS_MODE === 'fake' ? LOCAL_SITE_URL : undefined);
  if (url === undefined && !warnedSiteUrlMissing.has(logger)) {
    warnedSiteUrlMissing.add(logger);
    logger.warn('seo.site_url_missing', { fix: 'export NEXT_PUBLIC_SITE_URL=https://<site> before npm run build, and deploy with -c siteUrl=https://<site>' });
  }
  return url?.replace(/\/+$/, '');
}

/** The absolute URL of a path, or undefined without a site URL; `/` maps to the bare origin, as Next.js does. */
export function buildAbsoluteUrl(siteUrl: string, path: string): string;
export function buildAbsoluteUrl(siteUrl: string | undefined, path: string): string | undefined;
export function buildAbsoluteUrl(siteUrl: string | undefined, path: string): string | undefined {
  if (siteUrl === undefined) return undefined;
  return path === '/' ? siteUrl : `${siteUrl}${path}`;
}
