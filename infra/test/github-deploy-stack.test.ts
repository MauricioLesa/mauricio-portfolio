import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEPLOY_ENVIRONMENT, GithubDeployStack } from '../lib/github-deploy-stack';

// T123: the role GitHub Actions assumes to deploy. Its trust and its permissions are the security
// boundary of the deploy workflow, so they are asserted exactly.

type Statement = { Effect?: string; Action?: unknown; Resource?: unknown; Principal?: unknown; Condition?: unknown };
type Resource = { Type: string; Properties?: Record<string, unknown> };

const EXISTING_PROVIDER_ARN = 'arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com';

function synth(existingOidcProviderArn?: string): Template {
  const stack = new GithubDeployStack(new App(), 'TestDeployStack', {
    env: { region: 'us-east-2' },
    existingOidcProviderArn,
  });
  return Template.fromStack(stack);
}

const resourcesOf = (template: Template, type: string) => Object.values(template.findResources(type)) as Resource[];

function onlyRole(template: Template): Resource {
  const roles = resourcesOf(template, 'AWS::IAM::Role');
  expect(roles).toHaveLength(1);
  return roles[0]!;
}

function trustStatements(template: Template): Statement[] {
  return (onlyRole(template).Properties!.AssumeRolePolicyDocument as { Statement: Statement[] }).Statement;
}

/** Every permission statement: inline role policies and standalone policies. */
function permissionStatements(template: Template): Statement[] {
  const role = onlyRole(template);
  const inline = ((role.Properties!.Policies as { PolicyDocument: { Statement: Statement[] } }[] | undefined) ?? []).flatMap(
    (p) => p.PolicyDocument.Statement,
  );
  const standalone = resourcesOf(template, 'AWS::IAM::Policy').flatMap(
    (p) => (p.Properties!.PolicyDocument as { Statement: Statement[] }).Statement,
  );
  return [...inline, ...standalone];
}

/** `arn:<partition>:iam::<account>:role/cdk-hnb659fds-<kind>-<account>-us-east-2`, as CloudFormation joins it. */
const bootstrapRoleArn = (kind: string) => ({
  'Fn::Join': [
    '',
    [
      'arn:',
      { Ref: 'AWS::Partition' },
      ':iam::',
      { Ref: 'AWS::AccountId' },
      `:role/cdk-hnb659fds-${kind}-`,
      { Ref: 'AWS::AccountId' },
      '-us-east-2',
    ],
  ],
});

describe('GithubDeployStack', () => {
  let template: Template;
  // A synth in a hook, not at collection time, with the same 60 s allowance as portfolio-stack.test.ts.
  beforeAll(() => {
    template = synth();
  }, 60_000);

  it('creates the GitHub OIDC provider for the STS audience', () => {
    template.resourceCountIs('AWS::IAM::OIDCProvider', 1);
    template.hasResourceProperties('AWS::IAM::OIDCProvider', {
      Url: 'https://token.actions.githubusercontent.com',
      ClientIdList: ['sts.amazonaws.com'],
    });
  });

  it('trusts only this repository\'s "AWS deploy" environment, with exact subject and audience', () => {
    const providers = Object.keys(template.findResources('AWS::IAM::OIDCProvider'));
    expect(trustStatements(template)).toEqual([
      {
        Effect: 'Allow',
        Action: 'sts:AssumeRoleWithWebIdentity',
        // Ref of an AWS::IAM::OIDCProvider is its ARN.
        Principal: { Federated: { Ref: providers[0] } },
        Condition: {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
            // Written out, not built from the constants: the immutable subject form of this repository,
            // and the environment name verbatim, space included.
            'token.actions.githubusercontent.com:sub':
              'repo:MauricioLesa@176785820/mauricio-portfolio@1451953721:environment:AWS deploy',
          },
        },
      },
    ]);
  });

  it('is deployed with the owner’s credentials, and its role carries the site boundary', () => {
    expect((template.toJSON() as { Parameters?: Record<string, unknown> }).Parameters?.BootstrapVersion).toBeUndefined();
    expect(onlyRole(template).Properties!.PermissionsBoundary).toEqual({ 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::', { Ref: 'AWS::AccountId' }, ':policy/boundary-for-portfolio-site']] });
  });

  it('keeps sessions to one hour and attaches no managed policies', () => {
    const props = onlyRole(template).Properties!;
    expect(props.MaxSessionDuration).toBe(3600);
    expect(props.ManagedPolicyArns).toBeUndefined();
  });

  it('may only assume the four CDK bootstrap roles of us-east-2, nothing else', () => {
    expect(permissionStatements(template)).toEqual([
      {
        Effect: 'Allow',
        Action: 'sts:AssumeRole',
        Resource: ['deploy-role', 'file-publishing-role', 'image-publishing-role', 'lookup-role'].map(bootstrapRoleArn),
      },
    ]);
  });

  it('has no wildcard principal, action or resource anywhere', () => {
    const json = JSON.stringify(template.toJSON());
    expect(json).not.toMatch(/"Principal":\s*"\*"/);
    expect(json).not.toMatch(/"AWS":\s*"\*"/);
    expect(json).not.toMatch(/"(Action|Resource)":\s*"\*"/);
    expect(json).not.toMatch(/"sts:\*"|"iam:\*"/);
  });

  it('outputs the role ARN for the AWS_DEPLOY_ROLE_ARN secret', () => {
    const roleId = Object.keys(template.findResources('AWS::IAM::Role'))[0];
    template.hasOutput('DeployRoleArn', { Value: { 'Fn::GetAtt': [roleId, 'Arn'] } });
  });

  it('imports an existing provider instead of creating one when its ARN is given', () => {
    const imported = synth(EXISTING_PROVIDER_ARN);
    imported.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    expect(trustStatements(imported)[0]!.Principal).toEqual({ Federated: EXISTING_PROVIDER_ARN });
  });

  it('refuses a stack without a concrete region, because the bootstrap role names include it', () => {
    expect(() => new GithubDeployStack(new App(), 'NoRegion', {})).toThrow(/region/);
  });
});

describe('.github/workflows/deploy.yml', () => {
  // The role trusts one environment name; a workflow naming another would get no AWS access.
  it('deploys in the environment the role trusts', () => {
    const workflow = readFileSync(join(__dirname, '..', '..', '.github', 'workflows', 'deploy.yml'), 'utf8');
    const environments = [...workflow.matchAll(/^\s+environment:\s*(.+?)\s*$/gm)].map(([, name = '']) =>
      name.replace(/^(["'])(.*)\1$/, '$2'),
    );
    expect(environments).toEqual([DEPLOY_ENVIRONMENT]);
  });
});
