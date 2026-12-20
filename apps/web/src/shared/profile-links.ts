// The owner's profiles and this site's source code: one source for the footer, the Home contact
// area, the Person JSON-LD `sameAs` and their tests.

export type ExternalLink = {
  href: string;
  /** The visible text, which is also the link's accessible name. */
  label: string;
  /**
   * "me" marks a profile of the site owner (rel=me identity links). "noopener" only matters if a
   * link ever opens in a new tab; it is kept so that change can't leak `window.opener`.
   */
  rel: 'me noopener' | 'noopener';
};

export const GITHUB_PROFILE: ExternalLink = {
  href: 'https://github.com/MauricioLesa',
  label: 'GitHub',
  rel: 'me noopener',
};

/** The ñ in the profile name is percent-encoded (UTF-8), so the href is a plain-ASCII URL. */
export const LINKEDIN_PROFILE: ExternalLink = {
  href: 'https://www.linkedin.com/in/mauricio-lea%C3%B1o-salles-094a19326',
  label: 'LinkedIn',
  rel: 'me noopener',
};

export const SITE_SOURCE: ExternalLink = {
  href: 'https://github.com/MauricioLesa/mauricio-portfolio',
  label: 'Source of this site',
  rel: 'noopener',
};

/** The owner's own profiles, in display order (also the JSON-LD `sameAs`). */
export const OWNER_PROFILES: readonly ExternalLink[] = [GITHUB_PROFILE, LINKEDIN_PROFILE];

/** Every link in the site footer after the email: the profiles, then the source code. */
export const FOOTER_LINKS: readonly ExternalLink[] = [...OWNER_PROFILES, SITE_SOURCE];
