#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { GithubApiDeployStack } from '../lib/github-api-deploy-stack';

// T016: a CDK app of its own, deployed by the owner after GithubDeployStack (docs/deploy-api.md):
//   npx cdk deploy --app "npx tsx bin/github-api-deploy.ts" --profile dev
const app = new App();

new GithubApiDeployStack(app, 'GithubApiDeployStack', {
  env: { region: 'us-east-2' },
  description: 'Mauricio portfolio: GitHub Actions OIDC deploy role of the API (may only assume the papi bootstrap roles)',
});
