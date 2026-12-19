import type { App } from 'aws-cdk-lib';

/** A trimmed setting from CDK context (`-c key=value`), else from the environment variable; undefined when blank. */
export function contextOrEnv(app: App, contextKey: string, envKey: string): string | undefined {
  const fromContext: unknown = app.node.tryGetContext(contextKey);
  const value = typeof fromContext === 'string' ? fromContext : process.env[envKey];
  return value?.trim() ? value.trim() : undefined;
}

/** The site's canonical URL: context `siteUrl`, else NEXT_PUBLIC_SITE_URL, else `https://<DOMAIN_NAME>`. */
export function siteUrlSetting(app: App): string | undefined {
  const domainName = contextOrEnv(app, 'domainName', 'DOMAIN_NAME');
  return contextOrEnv(app, 'siteUrl', 'NEXT_PUBLIC_SITE_URL') ?? (domainName ? `https://${domainName}` : undefined);
}
