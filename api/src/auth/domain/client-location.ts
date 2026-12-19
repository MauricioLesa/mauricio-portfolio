/**
 * Where a sign-in came from, as CloudFront saw it (FR-056's exception): kept only on admin session
 * and audit records, never in logs. Each part is null when CloudFront sent nothing usable.
 */
export interface ClientLocation {
  /** The viewer's IP address, IPv4 or IPv6, without the port. */
  readonly ip: string | null;
  /** ISO 3166-1 alpha-2 country code. */
  readonly country: string | null;
  /** The subdivision part of an ISO 3166-2 code, e.g. `C` for Cochabamba (BO-C). */
  readonly region: string | null;
  readonly city: string | null;
}

/** No location: a request without CloudFront's viewer headers, or a record written without a request. */
export const UNKNOWN_LOCATION: ClientLocation = { ip: null, country: null, region: null, city: null };
