/** The optional custom domain (T033): both values or neither. */
export interface CustomDomain {
  /** The apex, e.g. `example.com`; `www.<apex>` is added to the certificate and redirected to it. */
  readonly domainName: string;
  /** The Route 53 hosted zone ID of the apex. */
  readonly hostedZoneId: string;
}

/** Lowercase labels of letters, digits and inner hyphens, and a TLD of letters. */
const DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** "Z" then uppercase letters and digits; the length cap only rejects obvious junk. */
const HOSTED_ZONE_ID_PATTERN = /^Z[A-Z0-9]{1,31}$/;

/** Validates both domain settings; returns them with the domain lowercased, undefined when neither is set, or throws naming the fix. */
export function parseCustomDomain(settings: { domainName?: string; hostedZoneId?: string }): CustomDomain | undefined {
  const { domainName, hostedZoneId } = settings;
  if (!domainName && !hostedZoneId) return undefined;
  if (!domainName || !hostedZoneId) {
    throw new Error(
      'Set both domainName and hostedZoneId (DOMAIN_NAME and HOSTED_ZONE_ID), or neither: ' +
        'the certificate is validated and the alias records are created in that hosted zone.',
    );
  }
  const lowercaseDomain = domainName.toLowerCase();
  if (lowercaseDomain.startsWith('www.')) {
    throw new Error(`domainName must be the apex (e.g. example.com), not ${domainName}: www is added and redirected to it.`);
  }
  if (!DOMAIN_PATTERN.test(lowercaseDomain)) {
    throw new Error(`domainName must be a bare domain such as example.com, without https:// or a path (got ${domainName}).`);
  }
  if (!HOSTED_ZONE_ID_PATTERN.test(hostedZoneId)) {
    throw new Error(`hostedZoneId must look like Z0123456789ABCDEFGHIJ (Route 53 → Hosted zones), got ${hostedZoneId}.`);
  }
  return { domainName: lowercaseDomain, hostedZoneId };
}

/** Returns the canonical site URL: `https://<domain>` with a domain (any other siteUrl throws), else siteUrl. */
export function deriveSiteUrl(siteUrl: string | undefined, domain: CustomDomain | undefined): string | undefined {
  if (!domain) return siteUrl;
  const domainUrl = `https://${domain.domainName}`;
  if (siteUrl && siteUrl.replace(/\/+$/, '').toLowerCase() !== domainUrl) {
    throw new Error(`siteUrl (SITE_URL / NEXT_PUBLIC_SITE_URL) must be ${domainUrl} when domainName is set, not ${siteUrl}.`);
  }
  return domainUrl;
}
