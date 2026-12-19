import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_DEPLOY_ENVIRONMENT, GithubApiDeployStack } from '../lib/github-api-deploy-stack';

// T016, T017: the role the Deploy API workflow assumes. Its trust and permissions are the security
// boundary of that workflow, so they are asserted exactly.

type Statement = Record<string, unknown>;
type Resource = { Properties: Record<string, unknown> };

/** `arn:<partition>:iam::<account>:role/cdk-papi-<kind>-<account>-us-east-2`, as CloudFormation joins it. */
const papiRoleArn = (kind: string) => ({
  'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::', { Ref: 'AWS::AccountId' }, `:role/cdk-papi-${kind}-`, { Ref: 'AWS::AccountId' }, '-us-east-2']],
});

describe('GithubApiDeployStack', () => {
  let template: Template;
  let role: Resource;
  beforeAll(() => {
    template = Template.fromStack(new GithubApiDeployStack(new App(), 'TestApiDeployStack', { env: { region: 'us-east-2' } }));
    const roles = Object.values(template.findResources('AWS::IAM::Role')) as Resource[];
    expect(roles).toHaveLength(1);
    role = roles[0]!;
  }, 60_000);

  it('trusts only the "AWS deploy API" environment of this repository, through the existing provider', () => {
    expect((role.Properties.AssumeRolePolicyDocument as { Statement: Statement[] }).Statement).toEqual([
      {
        Effect: 'Allow',
        Action: 'sts:AssumeRoleWithWebIdentity',
        Principal: {
          Federated: {
            'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::', { Ref: 'AWS::AccountId' }, ':oidc-provider/token.actions.githubusercontent.com']],
          },
        },
        Condition: {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
            'token.actions.githubusercontent.com:sub': 'repo:MauricioLesa@176785820/mauricio-portfolio@1451953721:environment:AWS deploy API',
          },
        },
      },
    ]);
    template.resourceCountIs('AWS::IAM::OIDCProvider', 0);
  });

  it('may only assume the four papi bootstrap roles, for at most one hour', () => {
    const policies = Object.values(template.findResources('AWS::IAM::Policy')) as Resource[];
    expect(policies.flatMap((policy) => (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement)).toEqual([
      {
        Effect: 'Allow',
        Action: 'sts:AssumeRole',
        Resource: ['deploy-role', 'file-publishing-role', 'image-publishing-role', 'lookup-role'].map(papiRoleArn),
      },
    ]);
    expect(role.Properties.MaxSessionDuration).toBe(3600);
    expect(role.Properties.ManagedPolicyArns).toBeUndefined();
  });

  it('sits under the path the site guardrail denies', () => {
    expect(role.Properties.Path).toBe('/github-deploy-api/');
  });

  it('is deployed with the caller’s own credentials, never through a bootstrap role', () => {
    expect((template.toJSON() as { Parameters?: Record<string, unknown> }).Parameters?.BootstrapVersion).toBeUndefined();
  });
});

describe('.github/workflows/deploy-api.yml', () => {
  // The role trusts one environment name; a workflow naming another would get no AWS access.
  it('deploys in the environment the role trusts', () => {
    const workflow = readFileSync(join(__dirname, '..', '..', '.github', 'workflows', 'deploy-api.yml'), 'utf8');
    const environments = [...workflow.matchAll(/^\s+environment:\s*(.+?)\s*$/gm)].map(([, name = '']) => name.replace(/^(["'])(.*)\1$/, '$2'));
    expect(environments).toEqual([API_DEPLOY_ENVIRONMENT]);
  });
});
