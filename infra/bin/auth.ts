#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { contextOrEnv, siteUrlSetting } from '../lib/app-settings';
import { AuthStack } from '../lib/auth-stack';

// A CDK app of its own, so neither the site's nor the API's deploy can change the user pool.
// The owner deploys it with their own credentials (quickstart):
//   npx cdk deploy --app "npx tsx bin/auth.ts" -c siteUrl=https://<site> -c cognitoDomainPrefix=<prefix> --profile dev
const app = new App();

const siteOrigin = siteUrlSetting(app);
const domainPrefix = contextOrEnv(app, 'cognitoDomainPrefix', 'COGNITO_DOMAIN_PREFIX');
if (!siteOrigin || !domainPrefix) {
  throw new Error('Set siteUrl (or NEXT_PUBLIC_SITE_URL / DOMAIN_NAME) and cognitoDomainPrefix before cdk synth/diff/deploy.');
}

new AuthStack(app, 'PortfolioAuthStack', {
  env: { region: 'us-east-2' },
  siteOrigin,
  localOrigin: contextOrEnv(app, 'localOrigin', 'LOCAL_SITE_ORIGIN'),
  domainPrefix,
  description: 'Mauricio portfolio: Cognito user pool and app clients for the admin sign-in',
});
