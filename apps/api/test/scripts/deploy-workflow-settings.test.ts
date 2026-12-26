import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/config.js';
import { IAM_ROLE_ARN } from '../../src/platform/db/migrations/steps.js';

// The Deploy API workflow checks the hand-copied settings before anything is deployed; these tests run
// its check steps in bash and keep their rules in step with the ones the API applies at startup.
const WORKFLOW = readFileSync(join(import.meta.dirname, '..', '..', '..', '..', '.github', 'workflows', 'deploy-api.yml'), 'utf8').replace(/\r\n/g, '\n');

/** The `run:` script of the workflow step with this name, dedented. */
function stepScript(name: string): string {
  const start = WORKFLOW.indexOf(`- name: ${name}`);
  const run = WORKFLOW.indexOf('run: |\n', start);
  const end = WORKFLOW.indexOf('\n\n', run);
  if (start < 0 || run < 0 || end < 0) throw new Error(`step not found: ${name}`);
  return WORKFLOW.slice(run + 'run: |\n'.length, end)
    .split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n');
}

const DEPLOY_STEP = stepScript("Check the deploy environment's secrets and variables");
const MIGRATE_STEP = stepScript("Check the migrate environment's secrets and variables");

const VALID_DEPLOY = {
  AWS_API_DEPLOY_ROLE_ARN: 'arn:aws:iam::123456789012:role/github-deploy-api/GithubApiDeployStack-ApiDeployRole1ABC',
  AWS_REGION: 'us-east-2',
  SITE_URL: 'https://d111111abcdef8.cloudfront.net',
  API_ORIGIN_SECRET_VERSION: '3',
  API_ORIGIN_SECRET_PREVIOUS_VERSION: '',
  API_RESERVED_CONCURRENCY: '5',
  COGNITO_DOMAIN: 'https://portfolio-admin.auth.us-east-2.amazoncognito.com',
  COGNITO_ISSUER: 'https://cognito-idp.us-east-2.amazonaws.com/us-east-2_AbCdEf123',
  COGNITO_CLIENT_ID: '1a2b3c4d5e6f7g8h9i0j1k2l3m',
  COGNITO_REDIRECT_URI: 'https://d111111abcdef8.cloudfront.net/api/auth/callback',
  OAUTH_JWKS_VERSION: '1',
  OAUTH_COOKIE_KEYS_VERSION: '2',
};

const VALID_MIGRATE = {
  AWS_API_MIGRATE_ROLE_ARN: 'arn:aws:iam::123456789012:role/github-deploy-api/GithubApiDeployStack-ApiMigrateRole1ABC',
  AWS_REGION: 'us-east-2',
  DSQL_ENDPOINT: 'abcdefghijklmnopqrstuvwxyz.dsql.us-east-2.on.aws',
  API_ROLE_ARN: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server',
};

/** Runs a check step as GitHub does (`bash -e`) with exactly these settings; returns its exit code and output. */
function run(script: string, env: Record<string, string>): { status: number | null; output: string } {
  const result = spawnSync('bash', ['-e', '-c', script], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/** True when the API would start with these Cognito settings (the DSQL and region settings fixed and valid). */
function apiAccepts(cognito: Partial<typeof VALID_DEPLOY>): boolean {
  try {
    loadConfig({
      SITE_ORIGIN: 'https://d111111abcdef8.cloudfront.net',
      DSQL_ENDPOINT: VALID_MIGRATE.DSQL_ENDPOINT,
      AWS_REGION: 'us-east-2',
      COGNITO_DOMAIN: VALID_DEPLOY.COGNITO_DOMAIN,
      COGNITO_ISSUER: VALID_DEPLOY.COGNITO_ISSUER,
      COGNITO_CLIENT_ID: VALID_DEPLOY.COGNITO_CLIENT_ID,
      COGNITO_REDIRECT_URI: VALID_DEPLOY.COGNITO_REDIRECT_URI,
      ...cognito,
    });
    return true;
  } catch {
    return false;
  }
}

// Each bad value is unique, so a test can show it never reaches the output.
const BAD_VALUES: Array<[keyof typeof VALID_DEPLOY, string]> = [
  ['COGNITO_DOMAIN', 'https://portfolio-admin.auth.us-east-2.amazoncognito.com/'],
  ['COGNITO_DOMAIN', 'http://portfolio-admin.auth.us-east-2.amazoncognito.com'],
  ['COGNITO_DOMAIN', 'https://portfolio-admin.auth.us-east-2.amazoncognito.com/login'],
  ['COGNITO_ISSUER', 'https://cognito-idp.us-east-2.amazonaws.com/us-east-2_AbCdEf123/'],
  ['COGNITO_ISSUER', 'https://cognito-idp.us-east-2.amazonaws.com/us-east-2_AbCdEf123?x=1'],
  ['COGNITO_ISSUER', 'cognito-idp.us-east-2.amazonaws.com/us-east-2_AbCdEf123'],
  ['COGNITO_CLIENT_ID', '1A2B3C4D5E6F7G8H9I0J1K2L3M'],
  ['COGNITO_CLIENT_ID', '1a2b3c4d-5e6f7g8h9i0j'],
  ['COGNITO_REDIRECT_URI', 'https://d111111abcdef8.cloudfront.net/api/auth/callback#top'],
  ['COGNITO_REDIRECT_URI', 'http://d111111abcdef8.cloudfront.net/api/auth/callback'],
  ['SITE_URL', 'https://d111111abcdef8.cloudfront.net/home'],
  ['SITE_URL', 'd111111abcdef8.cloudfront.net'],
  ['API_ORIGIN_SECRET_VERSION', '0'],
  ['API_ORIGIN_SECRET_VERSION', 'v3'],
  ['API_ORIGIN_SECRET_PREVIOUS_VERSION', '2.5'],
  ['API_RESERVED_CONCURRENCY', '0'],
  ['OAUTH_JWKS_VERSION', 'v4'],
  ['OAUTH_COOKIE_KEYS_VERSION', '0'],
  ['API_RESERVED_CONCURRENCY', 'five'],
  ['AWS_API_DEPLOY_ROLE_ARN', 'arn:aws:iam::12345:role/too-short-account'],
  ['AWS_REGION', 'us-east-1'],
];

describe('Deploy API settings check', () => {
  it('passes valid settings, with or without the Cognito set', () => {
    expect(run(DEPLOY_STEP, VALID_DEPLOY)).toMatchObject({ status: 0 });
    const withoutCognito = { ...VALID_DEPLOY, COGNITO_DOMAIN: '', COGNITO_ISSUER: '', COGNITO_CLIENT_ID: '', COGNITO_REDIRECT_URI: '' };
    expect(run(DEPLOY_STEP, withoutCognito)).toMatchObject({ status: 0 });
    expect(run(MIGRATE_STEP, VALID_MIGRATE)).toMatchObject({ status: 0 });
  });

  it.each(BAD_VALUES)('refuses a bad %s, naming it and its rule but never the value', (name, value) => {
    const { status, output } = run(DEPLOY_STEP, { ...VALID_DEPLOY, [name]: value });
    expect(status).toBe(1);
    expect(output).toContain(`::error::${name} must be`);
    expect(output).not.toContain(value);
  });

  it.each([' 5', '5 ', '"5"', "'5'", '5\n'])('refuses surrounding spaces or quotes instead of trimming them (%j)', (value) => {
    const { status, output } = run(DEPLOY_STEP, { ...VALID_DEPLOY, API_RESERVED_CONCURRENCY: value });
    expect(status).toBe(1);
    expect(output).toContain('::error::API_RESERVED_CONCURRENCY has spaces or quotes around it');
  });

  it('refuses one OAuth key version without the other, and passes neither', () => {
    const { status, output } = run(DEPLOY_STEP, { ...VALID_DEPLOY, OAUTH_COOKIE_KEYS_VERSION: '' });
    expect(status).toBe(1);
    expect(output).toContain('Set both OAUTH_JWKS_VERSION and OAUTH_COOKIE_KEYS_VERSION, or neither');
    expect(run(DEPLOY_STEP, { ...VALID_DEPLOY, OAUTH_JWKS_VERSION: '', OAUTH_COOKIE_KEYS_VERSION: '' })).toMatchObject({ status: 0 });
  });

  it('refuses a partial Cognito set', () => {
    const { status, output } = run(DEPLOY_STEP, { ...VALID_DEPLOY, COGNITO_CLIENT_ID: '' });
    expect(status).toBe(1);
    expect(output).toContain('Set all four COGNITO_* variables or none');
  });

  it.each([
    ['DSQL_ENDPOINT', 'abcdefghijklmnopqrstuvwxyz.dsql.us-east-1.on.aws'],
    ['DSQL_ENDPOINT', 'https://abcdefghijklmnopqrstuvwxyz.dsql.us-east-2.on.aws'],
    ['API_ROLE_ARN', 'portfolio-api-server'],
    ['AWS_API_MIGRATE_ROLE_ARN', 'arn:aws:iam::123456789012:user/someone'],
  ])('the migrate check refuses a bad %s without printing it', (name, value) => {
    const { status, output } = run(MIGRATE_STEP, { ...VALID_MIGRATE, [name]: value });
    expect(status).toBe(1);
    expect(output).toContain(`::error::${name} must be`);
    expect(output).not.toContain(value);
  });

  it('defines its rule helper once, as the same text in both steps', () => {
    const helper = (script: string) => script.slice(script.indexOf('# Formats'), script.indexOf('\n', script.indexOf("role_arn='")));
    expect(helper(DEPLOY_STEP)).not.toBe('');
    expect(helper(MIGRATE_STEP)).toBe(helper(DEPLOY_STEP));
  });
});

describe('Deploy API settings check agrees with the API', () => {
  // Stricter than the API on purpose: the Cognito domain is an origin, so a path is a copy mistake.
  const STRICTER_THAN_API = 'https://portfolio-admin.auth.us-east-2.amazoncognito.com/login';
  const cognitoCases = BAD_VALUES.filter(([name, value]) => name.startsWith('COGNITO_') && value !== STRICTER_THAN_API);

  it('the valid Cognito settings pass both', () => {
    expect(apiAccepts({})).toBe(true);
    expect(run(DEPLOY_STEP, VALID_DEPLOY).status).toBe(0);
  });

  it.each(cognitoCases)('a %s the API refuses at startup is refused before the deploy', (name, value) => {
    expect(apiAccepts({ [name]: value })).toBe(false);
    expect(run(DEPLOY_STEP, { ...VALID_DEPLOY, [name]: value }).status).toBe(1);
  });

  // Hosts and ports a loose pattern would accept but URL parsing refuses; the check may refuse more than the API, never less.
  it.each([
    'https://cognito-idp.example.com:99999/pool',
    'https://1.2.3.4.5/pool',
    'https://0x7g.1/pool',
    'https://-/pool',
    'https://localhost/pool',
    'https://cognito-idp.us-east-2.amazonaws.com/a b',
  ])('an issuer the check accepts is one the API accepts too (%s)', (issuer) => {
    const checkAccepts = run(DEPLOY_STEP, { ...VALID_DEPLOY, COGNITO_ISSUER: issuer }).status === 0;
    if (checkAccepts) expect(apiAccepts({ COGNITO_ISSUER: issuer })).toBe(true);
    expect(checkAccepts && !apiAccepts({ COGNITO_ISSUER: issuer })).toBe(false);
  });

  it('the role ARN rule matches the one the migration applies, in both steps', () => {
    for (const arn of [VALID_MIGRATE.API_ROLE_ARN, VALID_DEPLOY.AWS_API_DEPLOY_ROLE_ARN, 'arn:aws:iam::123456789012:user/someone', 'arn:aws:iam::123:role/x']) {
      expect(run(MIGRATE_STEP, { ...VALID_MIGRATE, API_ROLE_ARN: arn }).status === 0).toBe(IAM_ROLE_ARN.test(arn));
      expect(run(DEPLOY_STEP, { ...VALID_DEPLOY, AWS_API_DEPLOY_ROLE_ARN: arn }).status === 0).toBe(IAM_ROLE_ARN.test(arn));
    }
  });
});
