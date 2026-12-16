/** Placeholder written instead of a sensitive value. */
export const REDACTED = '[redacted]';

const SENSITIVE_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-csrf-token',
  'password',
  'secret',
  'token',
  'access_token',
  'id_token',
  'refresh_token',
  'code',
  'state',
  'body',
  'ip',
  'x-forwarded-for',
  'cloudfront-viewer-address',
]);

const MAX_DEPTH = 6;

/** Removes credentials, codes, bodies and client addresses from a value before it is logged. */
export function redact(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return value.replace(/\bBearer\s+\S+/gi, `Bearer ${REDACTED}`);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH || seen.has(value)) return REDACTED;
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1, seen));
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? REDACTED : redact(item, depth + 1, seen);
  }
  return copy;
}

/** Drops the query string from a URL path, since it can carry auth codes and state. */
export function withoutQuery(url: string): string {
  const queryStart = url.search(/[?#]/);
  return queryStart === -1 ? url : url.slice(0, queryStart);
}
