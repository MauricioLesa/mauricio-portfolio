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

/** True for an https URL with no query, fragment or trailing slash. */
function isHttpsUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.search && !url.hash && !value.endsWith('/');
}

const httpsUrl = z.string().refine(isHttpsUrl);

/** A shared secret CloudFront sends to the API origin: 32 to 256 characters, base64 or base64url. */
const originSecret = z.string().regex(/^[A-Za-z0-9+/_=-]{32,256}$/);

/** The Cognito and DSQL settings: all set to use AWS, or none to run with fail-closed stand-ins. */
const AWS_AUTH_SETTINGS = {
  COGNITO_DOMAIN: httpsUrl,
  COGNITO_ISSUER: httpsUrl,
  COGNITO_CLIENT_ID: z.string().regex(/^[a-z0-9]{1,128}$/),
  COGNITO_REDIRECT_URI: httpsUrl,
  DSQL_ENDPOINT: z.string().regex(/^[a-z0-9.-]{1,253}$/),
  AWS_REGION: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/),
};
const AWS_AUTH_NAMES = Object.keys(AWS_AUTH_SETTINGS) as Array<keyof typeof AWS_AUTH_SETTINGS>;

/** A JSON Web Key Set of P-256 keys, each holding its private part. */
const privateJwks = z
  .string()
  .transform((value, context) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      context.addIssue({ code: 'custom', message: 'not JSON' });
      return z.NEVER;
    }
  })
  .pipe(z.object({ keys: z.array(z.looseObject({ kty: z.literal('EC'), crv: z.literal('P-256'), d: z.string() })).min(1) }));

/** The OAuth server's settings: both set to turn it on, or neither to leave it off. */
const OAUTH_SERVER_SETTINGS = {
  // The keys the OAuth server signs with.
  OAUTH_JWKS: privateJwks,
  // Comma-separated keys that sign its cookies, newest first.
  OAUTH_COOKIE_KEYS: z
    .string()
    .transform((value) => value.split(','))
    .pipe(z.array(originSecret).min(1)),
};
const OAUTH_SERVER_NAMES = Object.keys(OAUTH_SERVER_SETTINGS) as Array<keyof typeof OAUTH_SERVER_SETTINGS>;

const settingsSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
    COMMIT: z
      .string()
      .optional()
      .transform((value) => value || 'unknown'),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    // The site's origin (scheme and host, no path); cookie-authenticated writes must come from it.
    SITE_ORIGIN: z.string().refine(isBareOrigin),
    // Lambda sets AWS_LAMBDA_FUNCTION_NAME; there the origin secret is required (FR-011, open question H(b)).
    AWS_LAMBDA_FUNCTION_NAME: z.string().optional(),
    ORIGIN_SECRET: z.preprocess((value) => (value === '' ? undefined : value), originSecret.optional()),
    // The secret before a rotation, accepted until the site sends the new one.
    ORIGIN_SECRET_PREVIOUS: z.preprocess((value) => (value === '' ? undefined : value), originSecret.optional()),
    ...Object.fromEntries(AWS_AUTH_NAMES.map((key) => [key, z.preprocess((value) => (value === '' ? undefined : value), AWS_AUTH_SETTINGS[key].optional())])),
    ...Object.fromEntries(OAUTH_SERVER_NAMES.map((key) => [key, z.preprocess((value) => (value === '' ? undefined : value), OAUTH_SERVER_SETTINGS[key].optional())])),
  })
  .superRefine((env, context) => {
    if (env.AWS_LAMBDA_FUNCTION_NAME !== undefined && env.ORIGIN_SECRET === undefined) {
      context.addIssue({ code: 'custom', path: ['ORIGIN_SECRET'], message: 'required on Lambda' });
    }
    if (env.ORIGIN_SECRET_PREVIOUS !== undefined && env.ORIGIN_SECRET === undefined) {
      context.addIssue({ code: 'custom', path: ['ORIGIN_SECRET'], message: 'required with ORIGIN_SECRET_PREVIOUS' });
    }
    const values = env as Record<string, unknown>;
    const oauthSet = OAUTH_SERVER_NAMES.filter((key) => values[key] !== undefined);
    if (oauthSet.length === 1) {
      for (const key of OAUTH_SERVER_NAMES) if (!oauthSet.includes(key)) context.addIssue({ code: 'custom', path: [key], message: 'required with the other OAuth server settings' });
    }
    // AWS_REGION alone is often set by the AWS tooling, so only the other settings switch AWS auth on.
    const set = AWS_AUTH_NAMES.filter((key) => values[key] !== undefined);
    if (set.every((key) => key === 'AWS_REGION') || set.length === AWS_AUTH_NAMES.length) return;
    for (const key of AWS_AUTH_NAMES) if (!set.includes(key)) context.addIssue({ code: 'custom', path: [key], message: 'required with the other AWS auth settings' });
  });

/** Where the auth adapters reach AWS. */
export interface AwsAuthSettings {
  readonly cognitoDomain: string;
  readonly cognitoIssuer: string;
  readonly cognitoClientId: string;
  readonly cognitoRedirectUri: string;
  readonly dsqlEndpoint: string;
  readonly region: string;
}

/** The API's settings, read once at startup. */
export interface AppConfig {
  readonly port: number;
  readonly commit: string;
  readonly logLevel: LogLevel;
  readonly siteOrigin: string;
  /** Values accepted in the origin secret header; absent off Lambda, where no check runs. */
  readonly originSecrets?: readonly string[];
  /** Absent when none of the AWS auth settings is set; the auth ports then fail closed. */
  readonly awsAuth?: AwsAuthSettings;
  /** Absent when the OAuth server's settings are not set; it is then not mounted. */
  readonly oauthServer?: OAuthServerSettings;
}

/** The keys the OAuth server signs its tokens and cookies with. */
export interface OAuthServerSettings {
  readonly jwks: { keys: Array<Record<string, unknown>> };
  readonly cookieKeys: readonly string[];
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
  const data = result.data as typeof result.data &
    Partial<Record<keyof typeof AWS_AUTH_SETTINGS, string>> & { OAUTH_JWKS?: OAuthServerSettings['jwks']; OAUTH_COOKIE_KEYS?: string[] };
  const originSecrets = data.ORIGIN_SECRET ? [data.ORIGIN_SECRET, ...(data.ORIGIN_SECRET_PREVIOUS ? [data.ORIGIN_SECRET_PREVIOUS] : [])] : undefined;
  const config: AppConfig = {
    port: data.PORT,
    commit: data.COMMIT,
    logLevel: data.LOG_LEVEL,
    siteOrigin: data.SITE_ORIGIN,
    ...(originSecrets ? { originSecrets } : {}),
    ...(data.OAUTH_JWKS && data.OAUTH_COOKIE_KEYS ? { oauthServer: { jwks: data.OAUTH_JWKS, cookieKeys: data.OAUTH_COOKIE_KEYS } } : {}),
  };
  if (!data.COGNITO_DOMAIN) return config;
  return {
    ...config,
    awsAuth: {
      cognitoDomain: data.COGNITO_DOMAIN,
      cognitoIssuer: data.COGNITO_ISSUER!,
      cognitoClientId: data.COGNITO_CLIENT_ID!,
      cognitoRedirectUri: data.COGNITO_REDIRECT_URI!,
      dsqlEndpoint: data.DSQL_ENDPOINT!,
      region: data.AWS_REGION!,
    },
  };
}
