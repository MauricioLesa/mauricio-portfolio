const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Where an app's redirect URI points, and whether that is the admin's own machine. */
export function redirectTarget(redirectUri: string): { host: string; loopback: boolean } {
  const { host, hostname } = new URL(redirectUri);
  return { host, loopback: LOOPBACK_HOSTS.has(hostname) };
}
