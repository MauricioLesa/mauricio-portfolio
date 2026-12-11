#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { GithubDeployStack } from '../lib/github-deploy-stack';

// T123: a CDK app of its own, so `cdk synth/deploy` of the portfolio (bin/portfolio.ts, the default
// app in cdk.json) never includes it. The owner deploys it once (docs/deploy.md):
//   npx cdk deploy --app "npx tsx bin/github-deploy.ts" --profile dev
const app = new App();

const existingOidcProviderContext: unknown = app.node.tryGetContext('existingOidcProviderArn');
const existingOidcProviderArn =
  typeof existingOidcProviderContext === 'string' && existingOidcProviderContext.trim()
    ? existingOidcProviderContext.trim()
    : undefined;

new GithubDeployStack(app, 'GithubDeployStack', {
  // Same region as PortfolioStack: the role may assume that region's CDK bootstrap roles, plus
  // us-east-1's for the optional custom domain's certificate (T033).
  env: { region: 'us-east-2' },
  existingOidcProviderArn,
  description: 'Mauricio portfolio: GitHub Actions OIDC deploy role (may only assume the CDK bootstrap roles)',
});
