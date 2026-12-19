import { z } from 'zod';

/** Injection token for the settings read at startup. */
export const APP_CONFIG = Symbol('APP_CONFIG');

const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

/** Log levels from most to least verbose. */
export type LogLevel = (typeof LOG_LEVELS)[number];

const DEFAULT_PORT = 4000;

/** True for an http(s) origin with no path, query or trailing slash, exactly as browsers send it in `Origin`. */
function isBareOrigin(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
}

const settingsSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
  COMMIT: z
    .string()
    .optional()
    .transform((value) => value || 'unknown'),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  // The site's origin (scheme and host, no path); cookie-authenticated writes must come from it.
  SITE_ORIGIN: z.string().refine(isBareOrigin),
});

/** The API's settings, read once at startup. */
export interface AppConfig {
  readonly port: number;
  readonly commit: string;
  readonly logLevel: LogLevel;
  readonly siteOrigin: string;
}

/** Thrown when a setting is missing or invalid; its message names settings, never values. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Reads and validates every setting from the environment. */
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const result = settingsSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
    throw new ConfigError(`Missing or invalid settings: ${names.join(', ')}`);
  }
  return { port: result.data.PORT, commit: result.data.COMMIT, logLevel: result.data.LOG_LEVEL, siteOrigin: result.data.SITE_ORIGIN };
}
