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
 * The site's public origin, without a trailing slash, for absolute URLs (sitemap, robots). In
 * Lambda it comes from NEXT_PUBLIC_SITE_URL, which CDK sets only when given `-c siteUrl=…`, so it
 * can be missing; callers then leave the absolute URLs out instead of failing, and the first
 * miss logs `seo.site_url_missing` so the gap shows up in CloudWatch.
 */
export function getSiteUrl(config: Config = getConfig(), logger: WarnLogger = log): string | undefined {
  const url = config.NEXT_PUBLIC_SITE_URL ?? (config.AWS_MODE === 'fake' ? LOCAL_SITE_URL : undefined);
  if (url === undefined && !warnedSiteUrlMissing.has(logger)) {
    warnedSiteUrlMissing.add(logger);
    logger.warn('seo.site_url_missing', { fix: 'deploy with -c siteUrl=https://<distribution domain>' });
  }
  return url?.replace(/\/+$/, '');
}
