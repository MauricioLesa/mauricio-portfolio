/** Placeholder written instead of a sensitive value. */
export const REDACTED = '[redacted]';

/** Keys redacted when they match exactly, after lowercasing and dropping `-` and `_`. */
const SENSITIVE_KEYS = new Set([
  'code',
  'state',
  'body',
  'ip',
  'xforwardedfor',
  'xrealip',
  'remoteaddress',
  'cloudfrontvieweraddress',
]);

/** Keys redacted when they contain one of these parts, e.g. `refreshToken`, `x-csrf-token`, `clientSecret`. */
const SENSITIVE_KEY_PARTS = ['token', 'secret', 'password', 'cookie', 'authorization', 'session', 'apikey', 'credential'];

const MAX_DEPTH = 6;

/** True when a field name may hold a credential, a code, a body or a client address. */
function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[-_]/g, '');
  return SENSITIVE_KEYS.has(normalized) || SENSITIVE_KEY_PARTS.some((part) => normalized.includes(part));
}

/** Removes bearer tokens and URL credentials (`scheme://user:pass@`) from free text. */
function redactText(text: string): string {
  return text
    .replace(/\bBearer\s+\S+/gi, `Bearer ${REDACTED}`)
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, `$1${REDACTED}@`);
}

/** Removes credentials, codes, bodies and client addresses from a value before it is logged. */
export function redact(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return redactText(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH || seen.has(value)) return REDACTED;
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1, seen));
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = isSensitiveKey(key) ? REDACTED : redact(item, depth + 1, seen);
  }
  return copy;
}

/** Drops the query string from a URL path, since it can carry auth codes and state. */
export function withoutQuery(url: string): string {
  const queryStart = url.search(/[?#]/);
  return queryStart === -1 ? url : url.slice(0, queryStart);
}
