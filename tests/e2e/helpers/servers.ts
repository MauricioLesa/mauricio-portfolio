// Which servers the e2e tests run against. Read by playwright.config.ts and the specs.

/** Set to test a running site instead of starting one; it may still be a local server. */
export const BASE_URL_OVERRIDE = process.env.PLAYWRIGHT_BASE_URL;

/** True when the tests run against a deployed site rather than a local fake-mode server. */
export const TESTING_DEPLOYED_SITE =
  BASE_URL_OVERRIDE !== undefined && !['localhost', '127.0.0.1'].includes(new URL(BASE_URL_OVERRIDE).hostname);

/**
 * A second fake-mode server with the sample eval runs (SEED_EVALS=1), for the seeded half of
 * evals.smoke.spec.ts. playwright.config.ts starts it on SEEDED_PORT. With PLAYWRIGHT_BASE_URL set,
 * only PLAYWRIGHT_SEEDED_BASE_URL provides one; without it the seeded tests are skipped.
 */
export const SEEDED_PORT = 3001;
export const SEEDED_BASE_URL =
  process.env.PLAYWRIGHT_SEEDED_BASE_URL ?? (BASE_URL_OVERRIDE ? undefined : `http://localhost:${SEEDED_PORT}`);
