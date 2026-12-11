/**
 * T033 (2026-12-11): the optional custom domain. Both values come together or not at all; without
 * them the stacks synthesize exactly as before and the site stays on its *.cloudfront.net address.
 */
export interface CustomDomain {
  /** The apex, e.g. `example.com`. `www.<apex>` is added to the certificate and redirected to it. */
  readonly domainName: string;
  /** The Route 53 hosted zone of the apex (Route 53 creates it when it registers the domain). */
  readonly hostedZoneId: string;
}

/** Lowercase labels of letters, digits and inner hyphens, and a TLD of letters. */
const DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Route 53 zone IDs: "Z" then uppercase letters and digits. The length cap only rejects obvious junk. */
const HOSTED_ZONE_ID_PATTERN = /^Z[A-Z0-9]{1,31}$/;

/**
 * Checks the raw settings (CDK context or environment) and returns the domain, or undefined when
 * neither is set. Throws with the fix in the message, so a typo fails at synth rather than at deploy.
 */
export function parseCustomDomain(raw: { domainName?: string; hostedZoneId?: string }): CustomDomain | undefined {
  const { domainName, hostedZoneId } = raw;
  if (!domainName && !hostedZoneId) return undefined;
  if (!domainName || !hostedZoneId) {
    throw new Error(
      'Set both domainName and hostedZoneId (DOMAIN_NAME and HOSTED_ZONE_ID), or neither: ' +
        'the certificate is validated and the alias records are created in that hosted zone.',
    );
  }
  const domain = domainName.toLowerCase();
  if (domain.startsWith('www.')) {
    throw new Error(`domainName must be the apex (e.g. example.com), not ${domainName}: www is added and redirected to it.`);
  }
  if (!DOMAIN_PATTERN.test(domain)) {
    throw new Error(`domainName must be a bare domain such as example.com, without https:// or a path (got ${domainName}).`);
  }
  if (!HOSTED_ZONE_ID_PATTERN.test(hostedZoneId)) {
    throw new Error(`hostedZoneId must look like Z0123456789ABCDEFGHIJ (Route 53 → Hosted zones), got ${hostedZoneId}.`);
  }
  return { domainName: domain, hostedZoneId };
}

/**
 * The canonical site URL. With a domain it is always `https://<domain>`: a different `siteUrl`
 * (say the old *.cloudfront.net one) would put a redirecting host in canonical links and the CV, so
 * it is refused instead of silently overridden, because the build job inlines the same value.
 */
export function resolveSiteUrl(siteUrl: string | undefined, domain: CustomDomain | undefined): string | undefined {
  if (!domain) return siteUrl;
  const expected = `https://${domain.domainName}`;
  if (siteUrl && siteUrl.replace(/\/+$/, '').toLowerCase() !== expected) {
    throw new Error(`siteUrl (SITE_URL / NEXT_PUBLIC_SITE_URL) must be ${expected} when domainName is set, not ${siteUrl}.`);
  }
  return expected;
}
