import 'server-only';

// T013: structured JSON-line logs, one object per line, so CloudWatch Logs Insights can query
// fields directly. Logs must never hold an IP, a visitor hash or a secret: those keys are dropped
// at any depth, whatever the caller passes.

export type LogData = Record<string, unknown>;

export interface Logger {
  info(msg: string, data?: LogData): void;
  warn(msg: string, data?: LogData): void;
  error(msg: string, data?: LogData): void;
}

// Keys are compared in lower case with `-` and `_` removed, so `visitor_hash`, `x-api-key` and
// `clientIP` match too.
/** Whole keys only: `ip` alone, so `tooltip` or `zipCode` survive. */
const FORBIDDEN_KEYS = new Set([
  'ip',
  'clientip',
  'sourceip',
  'ipaddress',
  'remoteaddress',
  'forwardedfor',
  'xforwardedfor',
  'cloudfrontvieweraddress',
]);
/** Anywhere in the key: `anthropicApiKey`, `dbPassword`, `accessToken`, `tokenValue`, `jwtPayload`. */
const FORBIDDEN_PARTS = [
  'secret',
  'apikey',
  'privatekey',
  'password',
  'credential',
  'authorization',
  'bearer',
  'jwt',
  'cookie',
  'token',
  'visitorhash',
];
/** The token counts this logger exists for; they contain `token` but hold no secret. */
const ALLOWED_KEYS = new Set(['inputtokens', 'outputtokens', 'cachereadtokens', 'cachewritetokens', 'maxtokens']);

function isForbidden(key: string): boolean {
  const k = key.toLowerCase().replace(/[-_]/g, '');
  if (ALLOWED_KEYS.has(k)) return false;
  return FORBIDDEN_KEYS.has(k) || FORBIDDEN_PARTS.some((part) => k.includes(part));
}

function scrub(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => scrub(item, seen));
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !isForbidden(key))
      .map(([key, item]) => [key, scrub(item, seen)]),
  );
}

export function createLogger(write: (line: string) => void = (line) => console.log(line), now = () => new Date()): Logger {
  const emit = (level: 'info' | 'warn' | 'error', msg: string, data: LogData = {}) =>
    // `level`, `msg` and `time` come last so caller data can't overwrite them.
    write(JSON.stringify({ ...(scrub(data) as LogData), level, msg, time: now().toISOString() }));

  return {
    info: (msg, data) => emit('info', msg, data),
    warn: (msg, data) => emit('warn', msg, data),
    error: (msg, data) => emit('error', msg, data),
  };
}

export const log = createLogger();
