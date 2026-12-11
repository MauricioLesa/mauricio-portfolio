import 'server-only';
import { z } from 'zod';

// T012: one zod schema for every app variable in .env.example. Some are read only by tasks that
// aren't built yet (Bedrock, the CV download, seeded evals, analytics).
// Variables that only one module needs are optional here and required by that module with
// `requireConfig`, so the content pages run without any assistant, CV or AWS setting.
// Not here: PLAYWRIGHT_BASE_URL (read by playwright.config.ts), DOMAIN_NAME and
// BUDGET_ALERT_EMAIL (read by infra/), and the Lambda Web Adapter variables (read by the adapter).

/** `.env` files write unset values as `KEY=`; treat that as missing so defaults apply. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const usd = z.coerce.number().nonnegative();
const perHour = z.coerce.number().int().positive();

const ConfigSchema = z.object({
  // `fake` uses in-memory stores and needs no AWS access (dev, tests, CI). It is the default, as
  // shipped; CDK sets `real` on the Lambda function.
  AWS_MODE: optional(z.enum(['real', 'fake'])).default('fake'),
  AWS_REGION: optional(z.string()).default('us-east-2'),

  CHAT_PROVIDER: optional(z.enum(['anthropic', 'fake'])).default('fake'),
  CHAT_MODEL_ID: optional(z.string()),
  CHAT_EFFORT: optional(z.enum(['low', 'medium', 'high'])),
  ANTHROPIC_API_KEY: optional(z.string()),
  ANTHROPIC_KEY_PARAM: optional(z.string()),
  // For the Bedrock provider and the LLM judge (T074, T084), once Bedrock is unblocked.
  BEDROCK_CHAT_MODEL_ID: optional(z.string()),
  BEDROCK_JUDGE_MODEL_ID: optional(z.string()),

  DYNAMO_TABLE_NAME: optional(z.string()),
  CV_BUCKET_NAME: optional(z.string()),
  CV_OBJECT_KEY: optional(z.string()),
  VISITOR_HASH_SECRET_PARAM: optional(z.string()),

  // No defaults for the caps: with a real provider they must be set at deploy time (limits.ts).
  SPEND_CAP_DAILY_USD: optional(usd),
  SPEND_CAP_MONTHLY_USD: optional(usd),
  RATE_LIMIT_CHAT_PER_HOUR: optional(perHour).default(20),
  RATE_LIMIT_CV_PER_HOUR: optional(perHour).default(10),
  // 0.5, the eval runner's own default, rather than the spec's 1: the stricter of the two limits.
  EVAL_MAX_COST_USD: optional(usd).default(0.5),
  SEED_EVALS: optional(z.literal('1')),

  NEXT_PUBLIC_SITE_URL: optional(z.url()),
  NEXT_PUBLIC_SITE_NAME: optional(z.string()),
  // The content of Google Search Console's `google-site-verification` meta tag. Not a secret (every
  // visitor can read it); baked into the prerendered pages, so export it before `npm run build`.
  NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION: optional(z.string()),
  NEXT_PUBLIC_UMAMI_WEBSITE_ID: optional(z.string()),
});

export type Config = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/**
 * Parses an environment. The error names each invalid key and the problem, never the value,
 * because some of these values are secrets.
 */
export function parseConfig(env: Record<string, string | undefined>): Config {
  const result = ConfigSchema.safeParse(env);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new ConfigError(`Invalid environment configuration:\n  ${problems.join('\n  ')}`);
}

let cached: Config | undefined;

/** The process configuration, parsed on first use and then kept. */
export function getConfig(): Config {
  cached ??= parseConfig(process.env);
  return cached;
}

type OptionalKey = { [K in keyof Config]-?: undefined extends Config[K] ? K : never }[keyof Config];

/** For a module that can't run without an optional setting: returns it, or throws naming it. */
export function requireConfig<K extends OptionalKey>(config: Config, key: K): NonNullable<Config[K]> {
  const value = config[key];
  if (value === undefined) throw new ConfigError(`Set ${key}`);
  return value as NonNullable<Config[K]>;
}

/** True for the offline fake chat provider (dev, tests, CI): no paid model calls, no cost. */
export function isFakeChat(config: Config): boolean {
  return config.CHAT_PROVIDER === 'fake';
}
