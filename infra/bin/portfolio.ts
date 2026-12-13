#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { CERTIFICATE_REGION, CertificateStack } from '../lib/certificate-stack';
import { type CustomDomain, parseCustomDomain, deriveSiteUrl } from '../lib/custom-domain';
import { PortfolioStack, type CustomDomainWithCertificate } from '../lib/portfolio-stack';

const app = new App();

/** CDK context (`-c key=value`) wins over the environment variable of the same meaning. */
function setting(contextKey: string, envKey: string): string | undefined {
  const fromContext: unknown = app.node.tryGetContext(contextKey);
  const value = typeof fromContext === 'string' ? fromContext : process.env[envKey];
  return value?.trim() ? value.trim() : undefined;
}

const customDomain = parseCustomDomain({
  domainName: setting('domainName', 'DOMAIN_NAME'),
  hostedZoneId: setting('hostedZoneId', 'HOSTED_ZONE_ID'),
});
const budgetAlertEmail = setting('budgetAlertEmail', 'BUDGET_ALERT_EMAIL');
const siteUrl = deriveSiteUrl(setting('siteUrl', 'NEXT_PUBLIC_SITE_URL'), customDomain);

// CDK context: a number from cdk.json, or a string from `-c reservedConcurrency=…`. Unset → stack default (10).
const reservedConcurrencySetting: unknown = app.node.tryGetContext('reservedConcurrency');
const reservedConcurrency =
  reservedConcurrencySetting === undefined ? undefined : Number(reservedConcurrencySetting);

// Assistant settings: deploy-time only, so they stay out of the public repo (owner decision 2026-11-23).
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

if (!budgetAlertEmail) {
  throw new Error(
    'BUDGET_ALERT_EMAIL is required (FR-033). Pass `-c budgetAlertEmail=you@example.com` or set the BUDGET_ALERT_EMAIL env var.',
  );
}

const SITE_REGION = 'us-east-2';
// Analysis I3: crossRegionReferences needs an account, so only a domain makes synth need AWS credentials.
const account = process.env.CDK_DEFAULT_ACCOUNT;

/** Creates the us-east-1 certificate stack for the domain and returns the domain with its certificate. */
function attachCertificate(domain: CustomDomain): CustomDomainWithCertificate {
  if (!account) {
    throw new Error(
      'A custom domain needs the AWS account for its us-east-1 certificate stack: run cdk with AWS credentials ' +
        '(--profile …) or set CDK_DEFAULT_ACCOUNT.',
    );
  }
  const certificateStack = new CertificateStack(app, 'PortfolioCertificateStack', {
    env: { region: CERTIFICATE_REGION, account },
    crossRegionReferences: true,
    customDomain: domain,
    description: 'Mauricio portfolio: ACM certificate for the custom domain (CloudFront needs it in us-east-1)',
  });
  return { ...domain, certificate: certificateStack.certificate };
}

const domainWithCertificate = customDomain && attachCertificate(customDomain);

new PortfolioStack(app, 'PortfolioStack', {
  env: customDomain ? { region: SITE_REGION, account } : { region: SITE_REGION },
  crossRegionReferences: Boolean(customDomain),
  customDomain: domainWithCertificate,
  budgetAlertEmail,
  assistant,
  siteUrl,
  reservedConcurrency,
  description: 'Mauricio portfolio: Next.js on Lambda (Web Adapter) behind CloudFront, S3, DynamoDB, budget',
});
