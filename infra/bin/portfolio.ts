#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { PortfolioStack } from '../lib/portfolio-stack';
import { contextOrEnv, siteUrlSetting } from '../lib/app-settings';
import { parseSecretVersion } from '../lib/api-origin';

const app = new App();

const domainName = contextOrEnv(app, 'domainName', 'DOMAIN_NAME');
const budgetAlertEmail = contextOrEnv(app, 'budgetAlertEmail', 'BUDGET_ALERT_EMAIL');
const siteUrl = siteUrlSetting(app);

// CDK context: a number from cdk.json, or a string from `-c reservedConcurrency=…`. Unset → stack default (10).
const reservedConcurrencySetting: unknown = app.node.tryGetContext('reservedConcurrency');
const reservedConcurrency =
  reservedConcurrencySetting === undefined ? undefined : Number(reservedConcurrencySetting);

// Assistant settings: deploy-time only, so they stay out of the public repo (2026-11-23).
const assistantKeys = {
  provider: 'CHAT_PROVIDER',
  modelId: 'CHAT_MODEL_ID',
  effort: 'CHAT_EFFORT',
  spendCapDailyUsd: 'SPEND_CAP_DAILY_USD',
  spendCapMonthlyUsd: 'SPEND_CAP_MONTHLY_USD',
} as const;
const missing = Object.values(assistantKeys).filter((key) => !process.env[key]?.trim());
if (missing.length) {
  throw new Error(`Set these environment variables before cdk synth/diff/deploy: ${missing.join(', ')}`);
}
const assistant = Object.fromEntries(
  Object.entries(assistantKeys).map(([prop, key]) => [prop, process.env[key]!.trim()]),
) as Record<keyof typeof assistantKeys, string>;

// T021: the API routes, once ApiStack is deployed. The domain turns them on and then needs the secret's
// version; without the domain the site is as it was (the version alone is set before the API's first deploy).
const apiOriginDomain = contextOrEnv(app, 'apiOriginDomain', 'API_ORIGIN_DOMAIN');
const apiOriginSecretVersion = parseSecretVersion(
  'originSecretVersion',
  contextOrEnv(app, 'originSecretVersion', 'API_ORIGIN_SECRET_VERSION'),
);
if (apiOriginDomain !== undefined && apiOriginSecretVersion === undefined) {
  throw new Error('apiOriginDomain needs originSecretVersion (the SSM version of the API origin secret).');
}
const api =
  apiOriginDomain && apiOriginSecretVersion ? { originDomain: apiOriginDomain, originSecretVersion: apiOriginSecretVersion } : undefined;

if (!budgetAlertEmail) {
  throw new Error(
    'BUDGET_ALERT_EMAIL is required (FR-033). Pass `-c budgetAlertEmail=you@example.com` or set the BUDGET_ALERT_EMAIL env var.',
  );
}

// Analysis I3 (2026-11-14): `crossRegionReferences` needs an explicit account, so it
// is turned on only when the optional us-east-1 CertificateStack exists (DOMAIN_NAME set, wired by T033).
// Without a domain the stack stays account-agnostic and `cdk synth` needs no AWS credentials.
new PortfolioStack(app, 'PortfolioStack', {
  env: domainName
    ? { region: 'us-east-2', account: process.env.CDK_DEFAULT_ACCOUNT }
    : { region: 'us-east-2' },
  crossRegionReferences: Boolean(domainName),
  budgetAlertEmail,
  assistant,
  siteUrl,
  reservedConcurrency,
  api,
  description: 'Mauricio portfolio: Next.js on Lambda (Web Adapter) behind CloudFront, S3, DynamoDB, budget',
});
