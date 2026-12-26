import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN_SECRET_HEADER } from '../lib/api-origin';
import { API_FUNCTION_NAME, ApiStack, type ApiStackProps } from '../lib/api-stack';

type Resource = { Type: string; Properties: Record<string, unknown> };
type Statement = { Effect: string; Action: unknown; Resource: unknown };

let codeDir: string;

function synth(overrides: Partial<ApiStackProps> = {}): Template {
  const stack = new ApiStack(new App(), 'TestApiStack', {
    env: { region: 'us-east-2' },
    siteOrigin: 'https://site.example',
    originSecretVersions: { current: 2 },
    reservedConcurrency: 5,
    lambdaCodePath: codeDir,
    ...overrides,
  });
  return Template.fromStack(stack);
}

const resourcesOf = (template: Template, type: string) => Object.values(template.findResources(type)) as Resource[];
const environmentOf = (template: Template) =>
  (resourcesOf(template, 'AWS::Lambda::Function')[0]!.Properties.Environment as { Variables: Record<string, unknown> }).Variables;

beforeAll(() => {
  // A stand-in for `npm run package:api-lambda`, so the tests need no build.
  codeDir = mkdtempSync(join(tmpdir(), 'api-stack-'));
  writeFileSync(join(codeDir, 'run.sh'), '#!/bin/bash\nexec node dist/main.js\n');
});

afterAll(() => rmSync(codeDir, { recursive: true, force: true }));

describe('ApiStack', () => {
  let template: Template;
  beforeAll(() => {
    template = synth();
  }, 60_000);

  it('checks the template against the papi bootstrap, not the site one', () => {
    const parameters = template.toJSON().Parameters as Record<string, { Default: string }>;
    expect(parameters.BootstrapVersion!.Default).toBe('/cdk-bootstrap/papi/version');
  });

  it('runs one function, the only one in the stack, for the Web Adapter', () => {
    const functions = resourcesOf(template, 'AWS::Lambda::Function');
    expect(functions).toHaveLength(1);
    expect(functions[0]!.Properties).toMatchObject({
      FunctionName: API_FUNCTION_NAME,
      Runtime: 'nodejs22.x',
      Architectures: ['arm64'],
      MemorySize: 512,
      Handler: 'run.sh',
    });
    expect(environmentOf(template)).toMatchObject({ AWS_LAMBDA_EXEC_WRAPPER: '/opt/bootstrap', AWS_LWA_PORT: '4000', PORT: '4000' });
  });

  it('reads the origin secret from SSM by version, so the template holds no secret', () => {
    expect(environmentOf(template).ORIGIN_SECRET).toBe('{{resolve:ssm:/portfolio/api-origin-secret:2}}');
    expect(environmentOf(template).ORIGIN_SECRET_PREVIOUS).toBeUndefined();
    const rotating = synth({ originSecretVersions: { current: 3, previous: 2 } });
    expect(environmentOf(rotating)).toMatchObject({
      ORIGIN_SECRET: '{{resolve:ssm:/portfolio/api-origin-secret:3}}',
      ORIGIN_SECRET_PREVIOUS: '{{resolve:ssm:/portfolio/api-origin-secret:2}}',
    });
  });

  it('reads both OAuth keys from SSM by version, or neither, so the OAuth server stays off', () => {
    expect(Object.keys(environmentOf(template)).filter((name) => name.startsWith('OAUTH_'))).toEqual([]);
    expect(environmentOf(synth({ oauthKeyVersions: { jwks: 4, cookieKeys: 7 } }))).toMatchObject({
      OAUTH_JWKS: '{{resolve:ssm:/portfolio-api/oauth-jwks:4}}',
      OAUTH_COOKIE_KEYS: '{{resolve:ssm:/portfolio-api/oauth-cookie-keys:7}}',
    });
  });

  it('sets no auth settings until all of them are given, so the API fails closed', () => {
    expect(Object.keys(environmentOf(template)).filter((name) => /^(COGNITO|DSQL)_/.test(name))).toEqual([]);
  });

  it('opens a function URL without IAM auth: the secret header is the origin check (open question H(b))', () => {
    template.hasResourceProperties('AWS::Lambda::Url', { AuthType: 'NONE' });
    expect(resourcesOf(template, 'AWS::Lambda::Url')).toHaveLength(1);
  });

  it('sets the DSQL endpoint from its own cluster with the auth settings', () => {
    const withAuth = synth({
      auth: { cognitoDomain: 'auth.example', cognitoIssuer: 'https://issuer.example', cognitoClientId: 'client', cognitoRedirectUri: 'https://site.example/api/auth/callback' },
    });
    expect(environmentOf(withAuth).DSQL_ENDPOINT).toEqual({ 'Fn::GetAtt': [expect.stringMatching(/^Database/), 'Endpoint'] });
  });

  it('creates one DSQL cluster with deletion protection, kept if the stack goes (T031)', () => {
    const clusters = Object.values(template.findResources('AWS::DSQL::Cluster')) as Array<Resource & { DeletionPolicy?: string; UpdateReplacePolicy?: string }>;
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.Properties.DeletionProtectionEnabled).toBe(true);
    expect([clusters[0]!.DeletionPolicy, clusters[0]!.UpdateReplacePolicy]).toEqual(['Retain', 'Retain']);
    expect(Object.keys(template.toJSON().Outputs as object)).toEqual(expect.arrayContaining(['ClusterArn', 'ClusterEndpoint', 'ServerRoleArn']));
  });

  it('gives its role a boundary, the API path, its own log writes and DbConnect on its cluster only, never DbConnectAdmin', () => {
    const [role] = resourcesOf(template, 'AWS::IAM::Role');
    expect(role!.Properties).toMatchObject({ RoleName: API_FUNCTION_NAME, Path: '/portfolio-api/' });
    expect(JSON.stringify(role!.Properties.PermissionsBoundary)).toContain(':policy/boundary-for-portfolio-api');
    expect(role!.Properties.ManagedPolicyArns).toBeUndefined();
    const statements = resourcesOf(template, 'AWS::IAM::Policy').flatMap(
      (policy) => (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement,
    );
    expect(statements.map((statement) => statement.Action)).toEqual([['logs:CreateLogStream', 'logs:PutLogEvents'], 'dsql:DbConnect']);
    expect(statements[1]!.Resource).toEqual({ 'Fn::GetAtt': [expect.stringMatching(/^Database/), 'ResourceArn'] });
    expect(JSON.stringify(statements)).not.toContain('DbConnectAdmin');
    expect(JSON.stringify(statements)).not.toContain('"*"');
  });

  it('keeps its logs for 30 days', () => {
    template.hasResourceProperties('AWS::Logs::LogGroup', { LogGroupName: `/aws/lambda/${API_FUNCTION_NAME}`, RetentionInDays: 30 });
  });

  it('tags every taggable resource with project=portfolio-api', () => {
    for (const type of ['AWS::Lambda::Function', 'AWS::IAM::Role', 'AWS::Logs::LogGroup', 'AWS::DSQL::Cluster']) {
      for (const resource of resourcesOf(template, type)) {
        expect(resource.Properties.Tags).toEqual(expect.arrayContaining([{ Key: 'project', Value: 'portfolio-api' }]));
      }
    }
  });

  it('outputs the origin domain for the site deploy', () => {
    expect(Object.keys(template.toJSON().Outputs as object)).toContain('ApiOriginDomain');
  });

  it('reserves the given concurrency (FR-067)', () => {
    expect(resourcesOf(template, 'AWS::Lambda::Function')[0]!.Properties.ReservedConcurrentExecutions).toBe(5);
  });

  it.each([0, -1, 2.5, Number.NaN])('refuses reservedConcurrency %s: 0 would throttle every request, and none is not allowed', (value) => {
    expect(() => synth({ reservedConcurrency: value })).toThrow(/reservedConcurrency/);
  });

  it.each(['http://site.example', 'https://site.example/', 'https://site.example/admin'])('refuses siteOrigin %s', (siteOrigin) => {
    expect(() => synth({ siteOrigin })).toThrow(/siteOrigin/);
  });
});

describe('the origin secret header', () => {
  it('has the name the API checks', () => {
    const middleware = readFileSync(join(__dirname, '..', '..', 'apps', 'api', 'src', 'platform', 'http', 'origin-secret.middleware.ts'), 'utf8');
    expect(middleware).toContain(`export const ORIGIN_SECRET_HEADER = '${ORIGIN_SECRET_HEADER}';`);
  });
});
