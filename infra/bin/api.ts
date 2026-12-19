#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { parseSecretVersion } from '../lib/api-origin';
import { ApiStack, type ApiAuthSettings } from '../lib/api-stack';
import { contextOrEnv, siteUrlSetting } from '../lib/app-settings';

// A CDK app of its own, synthesised with the `papi` bootstrap, so the API deploy can't touch the site's stacks.
//   npx cdk deploy ApiStack --app "npx tsx bin/api.ts" -c siteUrl=https://<site> -c originSecretVersion=<n>
const app = new App();

const siteUrl = siteUrlSetting(app);
const current = parseSecretVersion('originSecretVersion', contextOrEnv(app, 'originSecretVersion', 'API_ORIGIN_SECRET_VERSION'));
const previous = parseSecretVersion(
  'originSecretPreviousVersion',
  contextOrEnv(app, 'originSecretPreviousVersion', 'API_ORIGIN_SECRET_PREVIOUS_VERSION'),
);
if (!siteUrl || current === undefined) {
  throw new Error('Set siteUrl (or NEXT_PUBLIC_SITE_URL / DOMAIN_NAME) and originSecretVersion before cdk synth/diff/deploy.');
}

// All five together or none (the DSQL endpoint arrives with the DSQL stack); a partial set is a mistake.
const authKeys = {
  cognitoDomain: 'COGNITO_DOMAIN',
  cognitoIssuer: 'COGNITO_ISSUER',
  cognitoClientId: 'COGNITO_CLIENT_ID',
  cognitoRedirectUri: 'COGNITO_REDIRECT_URI',
  dsqlEndpoint: 'DSQL_ENDPOINT',
} as const;
const authValues = Object.entries(authKeys).map(([key, envKey]) => [key, contextOrEnv(app, key, envKey)] as const);
const missingAuth = authValues.filter(([, value]) => value === undefined).map(([key]) => key);
if (missingAuth.length > 0 && missingAuth.length < authValues.length) {
  throw new Error(`Set all of the API's auth settings or none; missing: ${missingAuth.join(', ')}`);
}
const auth = missingAuth.length === 0 ? (Object.fromEntries(authValues) as unknown as ApiAuthSettings) : undefined;

// Its own key: cdk.json's reservedConcurrency is the site's. A number from cdk.json, or a string from -c; unset → none reserved.
const reservedConcurrencySetting: unknown = app.node.tryGetContext('apiReservedConcurrency');

new ApiStack(app, 'ApiStack', {
  env: { region: 'us-east-2' },
  siteOrigin: new URL(siteUrl).origin,
  originSecretVersions: { current, previous },
  auth,
  commit: contextOrEnv(app, 'commit', 'GITHUB_SHA'),
  reservedConcurrency: reservedConcurrencySetting === undefined ? undefined : Number(reservedConcurrencySetting),
  description: 'Mauricio portfolio: the API (NestJS on Lambda with the Web Adapter), reached through the site CloudFront',
});
