#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { parseSecretVersion } from '../lib/api-origin';
import { ApiStack, type ApiAuthSettings } from '../lib/api-stack';
import { contextOrEnv, siteUrlSetting } from '../lib/app-settings';

// A CDK app of its own, synthesised with the `papi` bootstrap, so the API deploy can't touch the site's stacks.
//   npx cdk deploy ApiStack --app "npx tsx bin/api.ts" -c siteUrl=https://<site> -c originSecretVersion=<n> -c apiReservedConcurrency=<n>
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

// All four together or none (they arrive with the Cognito stack); a partial set is a mistake.
const authKeys = {
  cognitoDomain: 'COGNITO_DOMAIN',
  cognitoIssuer: 'COGNITO_ISSUER',
  cognitoClientId: 'COGNITO_CLIENT_ID',
  cognitoRedirectUri: 'COGNITO_REDIRECT_URI',
} as const;
const authValues = Object.entries(authKeys).map(([key, envKey]) => [key, contextOrEnv(app, key, envKey)] as const);
const missingAuth = authValues.filter(([, value]) => value === undefined).map(([key]) => key);
if (missingAuth.length > 0 && missingAuth.length < authValues.length) {
  throw new Error(`Set all of the API's auth settings or none; missing: ${missingAuth.join(', ')}`);
}
const auth = missingAuth.length === 0 ? (Object.fromEntries(authValues) as unknown as ApiAuthSettings) : undefined;

// The OAuth keys' SSM versions: both or neither; neither leaves the OAuth server off.
const jwks = parseSecretVersion('oauthJwksVersion', contextOrEnv(app, 'oauthJwksVersion', 'OAUTH_JWKS_VERSION'));
const cookieKeys = parseSecretVersion('oauthCookieKeysVersion', contextOrEnv(app, 'oauthCookieKeysVersion', 'OAUTH_COOKIE_KEYS_VERSION'));
if ((jwks === undefined) !== (cookieKeys === undefined)) throw new Error('Set both oauthJwksVersion and oauthCookieKeysVersion, or neither.');
const oauthKeyVersions = jwks !== undefined && cookieKeys !== undefined ? { jwks, cookieKeys } : undefined;

// Required (FR-067). Its own key: cdk.json's reservedConcurrency is the site's.
const reservedConcurrency = contextOrEnv(app, 'apiReservedConcurrency', 'API_RESERVED_CONCURRENCY');
if (reservedConcurrency === undefined) {
  throw new Error('Set apiReservedConcurrency (after the Lambda concurrency quota increase, quickstart step 1).');
}

new ApiStack(app, 'ApiStack', {
  env: { region: 'us-east-2' },
  siteOrigin: new URL(siteUrl).origin,
  originSecretVersions: { current, previous },
  auth,
  oauthKeyVersions,
  commit: contextOrEnv(app, 'commit', 'GITHUB_SHA'),
  reservedConcurrency: Number(reservedConcurrency),
  description: 'Mauricio portfolio: the API (NestJS on Lambda with the Web Adapter), reached through the site CloudFront',
});
