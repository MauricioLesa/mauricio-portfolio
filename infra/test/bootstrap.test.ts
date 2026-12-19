import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apiBootstrapTemplate, siteBootstrapTemplate, STACKS_DENIED_TO_SITE, type Template } from '../lib/bootstrap-templates';

// T015, research R4: the two bootstrap templates are what keeps the site's deploys and the API's
// deploys apart, so their security-relevant statements are asserted here.

type Statement = { Sid?: string; Effect: string; Action?: string | string[]; NotAction?: string[]; Resource: unknown; Condition?: unknown };

const read = (name: string) => JSON.parse(readFileSync(join(__dirname, '..', 'bootstrap', name), 'utf8')) as Template;
const base = read('base.json');
const api = read('api.json');
const site = read('site.json');

const deployStatements = (template: Template) =>
  (template.Resources.DeploymentActionRole!.Properties.Policies as Array<{ PolicyDocument: { Statement: Statement[] } }>)[0]!.PolicyDocument.Statement;
const executionStatements = (template: Template) =>
  (template.Resources.CloudFormationExecutionRole!.Properties.Policies as Array<{ PolicyDocument: { Statement: Statement[] } }>)[0]!.PolicyDocument.Statement;
const actionsOf = (statement: Statement) => [statement.Action ?? []].flat();
const stackArn = (name: string) => ({ 'Fn::Sub': `arn:\${AWS::Partition}:cloudformation:\${AWS::Region}:\${AWS::AccountId}:stack/${name}/*` });

describe('bootstrap templates', () => {
  it('are exactly the patches of base.json, made by the pinned CLI', () => {
    const cdkVersion = (JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { devDependencies: Record<string, string> }).devDependencies['aws-cdk'];
    expect(base.Metadata).toEqual({ GeneratedBy: `cdk bootstrap --show-template --json, aws-cdk ${cdkVersion}` });
    expect(api).toEqual(apiBootstrapTemplate(base));
    expect(site).toEqual(siteBootstrapTemplate(base));
  });
});

describe('api.json', () => {
  it('lets the deploy role act on ApiStack only', () => {
    for (const statement of deployStatements(api)) {
      if (actionsOf(statement).some((action) => action.startsWith('cloudformation:'))) expect(statement.Resource).toEqual(stackArn('ApiStack'));
    }
  });

  it('gives CloudFormation no managed policy, so AdministratorAccess is gone', () => {
    expect(api.Resources.CloudFormationExecutionRole!.Properties.ManagedPolicyArns).toBeUndefined();
  });

  it('allows the execution role no action on every resource', () => {
    const wide = executionStatements(api).filter((statement) => statement.Effect === 'Allow' && statement.Resource === '*');
    expect(wide).toEqual([]);
    for (const statement of executionStatements(api)) expect(actionsOf(statement)).not.toContain('*');
  });

  it('creates and changes roles only under the API path and with its boundary', () => {
    const create = executionStatements(api).find((statement) => statement.Sid === 'CreateRolesWithTheBoundary')!;
    expect(create.Resource).toEqual({ 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:role/portfolio-api/*' });
    expect(create.Condition).toEqual({
      StringEquals: { 'iam:PermissionsBoundary': { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:policy/boundary-for-portfolio-api' } },
    });
    const iamAllows = executionStatements(api).filter((statement) => statement.Effect === 'Allow' && actionsOf(statement).some((action) => action.startsWith('iam:')));
    for (const statement of iamAllows) expect(statement.Resource).toEqual(create.Resource);
  });

  it('passes roles to Lambda only, and never lets the boundary change or go', () => {
    const pass = executionStatements(api).find((statement) => actionsOf(statement).includes('iam:PassRole'))!;
    expect(pass.Condition).toEqual({ StringEquals: { 'iam:PassedToService': 'lambda.amazonaws.com' } });
    const denied = executionStatements(api).filter((statement) => statement.Effect === 'Deny').flatMap(actionsOf);
    expect(denied).toEqual(expect.arrayContaining(['iam:CreatePolicyVersion', 'iam:SetDefaultPolicyVersion', 'iam:DeletePolicy', 'iam:DeleteRolePermissionsBoundary']));
  });

  it('creates the boundary before the execution role', () => {
    expect(api.Resources.BoundaryForPortfolioApi!.Properties.ManagedPolicyName).toBe('boundary-for-portfolio-api');
    expect((api.Resources.CloudFormationExecutionRole as Record<string, unknown>).DependsOn).toBe('BoundaryForPortfolioApi');
  });
});

describe('site.json', () => {
  it('denies the site deploy role every stack of the API, Cognito and the GitHub roles', () => {
    expect(STACKS_DENIED_TO_SITE).toEqual(['ApiStack', 'CDKToolkitApi', 'GithubDeployStack', 'GithubApiDeployStack', 'PortfolioAuthStack']);
    expect(deployStatements(site).at(-1)).toEqual({ Sid: 'NotTheOtherStacks', Effect: 'Deny', Action: 'cloudformation:*', Resource: STACKS_DENIED_TO_SITE.map(stackArn) });
  });

  it('keeps everything else of the base deploy role and execution role', () => {
    expect(deployStatements(site).slice(0, -1)).toEqual(deployStatements(base));
    expect(site.Resources.CloudFormationExecutionRole!.Properties.ManagedPolicyArns).toEqual(base.Resources.CloudFormationExecutionRole!.Properties.ManagedPolicyArns);
  });

  it('only denies in its guardrail, and denies assuming or changing the API roles', () => {
    const guardrail = executionStatements(site);
    expect(guardrail.every((statement) => statement.Effect === 'Deny')).toBe(true);
    const roles = guardrail.find((statement) => statement.Sid === 'NoApiRoles')!;
    expect(roles.Action).toEqual(['iam:*', 'sts:*']);
    expect(JSON.stringify(roles.Resource)).toContain('role/cdk-papi-*');
    expect(JSON.stringify(roles.Resource)).toContain('role/github-deploy-api/*');
  });

  it('lets the site read the origin secret but not change it', () => {
    const secret = executionStatements(site).find((statement) => statement.Sid === 'OriginSecretReadOnly')!;
    expect(secret).toEqual({
      Sid: 'OriginSecretReadOnly',
      Effect: 'Deny',
      NotAction: ['ssm:GetParameter', 'ssm:GetParameters'],
      Resource: { 'Fn::Sub': 'arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:parameter/portfolio/api-origin-secret' },
    });
  });
});
