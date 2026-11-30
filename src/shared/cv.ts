// The CV download's URLs, shared by its routes, its status pages' links and the tests.

export const CV_PAGES = {
  /** Where an expired, unknown or malformed CV link ends (FR-010). */
  linkExpired: '/cv/link-expired',
  /** Where a visitor past the hourly CV limit ends (FR-032). */
  tooManyRequests: '/cv/too-many-requests',
} as const;
