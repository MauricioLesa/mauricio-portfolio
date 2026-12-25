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
    const exceptions = ['DatabaseServiceRole', 'LookUpTheServerRoleBeforeItExists'];
    const iamAllows = executionStatements(api).filter(
      (statement) => statement.Effect === 'Allow' && !exceptions.includes(statement.Sid as string) && actionsOf(statement).some((action) => action.startsWith('iam:')),
    );
    for (const statement of iamAllows) expect(statement.Resource).toEqual(create.Resource);
    // Without the path, only the look-up and the rollback's delete, and only for the server role's own name.
    const pathless = executionStatements(api).find((statement) => statement.Sid === 'LookUpTheServerRoleBeforeItExists')!;
    expect(pathless).toMatchObject({
      Action: ['iam:GetRole', 'iam:DeleteRole'],
      Resource: { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:role/portfolio-api-server' },
    });
    expect(pathless.Condition).toBeUndefined();
  });

  it('creates and manages only DSQL clusters tagged as the API’s, never deletes one, and only DSQL’s own service role', () => {
    const dsql = executionStatements(api).filter((statement) => actionsOf(statement).some((action) => action.startsWith('dsql:')));
    expect(dsql.map((statement) => statement.Condition)).toEqual([
      { StringEquals: { 'aws:RequestTag/project': 'portfolio-api' } },
      { StringEquals: { 'aws:ResourceTag/project': 'portfolio-api' } },
    ]);
    expect(dsql.flatMap(actionsOf).filter((action) => /Delete|DbConnect|\*/.test(action))).toEqual([]);
    const serviceRole = executionStatements(api).find((statement) => statement.Sid === 'DatabaseServiceRole')!;
    expect(serviceRole).toMatchObject({ Action: 'iam:CreateServiceLinkedRole', Condition: { StringEquals: { 'iam:AWSServiceName': 'dsql.amazonaws.com' } } });
  });

  it('passes roles to Lambda only, and never lets the boundary change or go', () => {
    const pass = executionStatements(api).find((statement) => actionsOf(statement).includes('iam:PassRole'))!;
    expect(pass.Condition).toEqual({ StringEquals: { 'iam:PassedToService': 'lambda.amazonaws.com' } });
    const denied = executionStatements(api).filter((statement) => statement.Effect === 'Deny').flatMap(actionsOf);
    expect(denied).toEqual(expect.arrayContaining(['iam:CreatePolicyVersion', 'iam:SetDefaultPolicyVersion', 'iam:DeletePolicy', 'iam:DeleteRolePermissionsBoundary']));
  });

  it('lets the execution role resolve the origin secret and its own bootstrap version, and the deploy role too', () => {
    const resolve = executionStatements(api).find((statement) => statement.Sid === 'ResolveParameters')!;
    expect(resolve.Resource).toEqual([
      { 'Fn::Sub': 'arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:parameter/portfolio/api-origin-secret' },
      { 'Fn::Sub': 'arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:parameter${CdkBootstrapVersion}' },
    ]);
    const readVersion = deployStatements(api).find((statement) => statement.Sid === 'ReadVersion')!;
    expect(readVersion.Resource).toEqual(expect.arrayContaining(resolve.Resource as unknown[]));
  });

  it('lets both roles read the OAuth keys, and the site neither read nor change them', () => {
    const keys = ['/portfolio-api/oauth-jwks', '/portfolio-api/oauth-cookie-keys'].map((name) => ({
      'Fn::Sub': `arn:\${AWS::Partition}:ssm:\${AWS::Region}:\${AWS::AccountId}:parameter${name}`,
    }));
    expect(deployStatements(api).find((statement) => statement.Sid === 'ReadVersion')!.Resource).toEqual(expect.arrayContaining(keys));
    const apiParameters = { 'Fn::Sub': 'arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:parameter/portfolio-api/*' };
    expect(executionStatements(api).find((statement) => statement.Sid === 'ApiParameters')).toMatchObject({ Effect: 'Allow', Action: 'ssm:*', Resource: apiParameters });
    expect(executionStatements(site).find((statement) => statement.Sid === 'NoApiParameters')).toMatchObject({ Effect: 'Deny', Action: 'ssm:*', Resource: apiParameters });
    expect(JSON.stringify(deployStatements(site))).not.toContain('/portfolio-api/');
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

  it('denies CloudFormation on the other stacks to the execution role and every role it creates', () => {
    // CloudFormation runs a stack with its stored role, so a bounded site role could otherwise update ApiStack.
    expect(executionStatements(site).find((statement) => statement.Sid === 'NoOtherStacks')).toEqual({
      Sid: 'NoOtherStacks',
      Effect: 'Deny',
      Action: 'cloudformation:*',
      Resource: STACKS_DENIED_TO_SITE.map(stackArn),
    });
  });

  it('lets the site read the origin secret but not change it', () => {
    const secret = executionStatements(site).find((statement) => statement.Sid === 'OriginSecretReadOnly')!;
    expect(secret).toEqual({
      Sid: 'OriginSecretReadOnly',
      Effect: 'Deny',
      NotAction: ['ssm:GetParameter', 'ssm:GetParameters'],
      Resource: [
        { 'Fn::Sub': 'arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:parameter/portfolio/api-origin-secret' },
        { 'Fn::Sub': 'arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:parameter/cdk-bootstrap/papi/version' },
      ],
    });
  });

  it('creates the site boundary: everything but the guardrail denies, before the execution role', () => {
    const boundary = site.Resources.BoundaryForPortfolioSite!.Properties;
    expect(boundary.ManagedPolicyName).toBe('boundary-for-portfolio-site');
    expect((boundary.PolicyDocument as { Statement: Statement[] }).Statement).toEqual([
      { Sid: 'Everything', Effect: 'Allow', Action: '*', Resource: '*' },
      ...executionStatements(site),
    ]);
    expect((site.Resources.CloudFormationExecutionRole as Record<string, unknown>).DependsOn).toBe('BoundaryForPortfolioSite');
  });

  it('refuses any role without the site boundary, any user or key, and changes to the boundary or the bootstrap roles', () => {
    const guardrail = executionStatements(site);
    const roles = guardrail.find((statement) => statement.Sid === 'RolesOnlyWithTheSiteBoundary')!;
    expect(roles.Action).toEqual(expect.arrayContaining(['iam:CreateRole', 'iam:PutRolePermissionsBoundary', 'iam:PutRolePolicy', 'iam:AttachRolePolicy']));
    expect(roles.Condition).toEqual({
      StringNotEquals: { 'iam:PermissionsBoundary': { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:policy/boundary-for-portfolio-site' } },
    });
    // IAM is an allow list: users, keys, policy versions, providers and boundary removal are not on it.
    const iamAllowList = guardrail.find((statement) => statement.Sid === 'OnlyRoleManagement')!;
    expect(iamAllowList.Resource).toEqual({ 'Fn::Sub': 'arn:${AWS::Partition}:iam::*' });
    for (const action of ['iam:CreateUser', 'iam:CreateAccessKey', 'iam:CreatePolicyVersion', 'iam:UpdateSAMLProvider', 'iam:DeleteRolePermissionsBoundary']) {
      expect(iamAllowList.NotAction).not.toContain(action);
    }
    expect(guardrail.find((statement) => statement.Sid === 'NoAccountAdmin')!.Action).toEqual(expect.arrayContaining(['sso:*', 'identitystore:*', 'organizations:*']));
    expect(guardrail.find((statement) => statement.Sid === 'KeepTheSiteLimits')!.Resource).toEqual([
      { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:policy/boundary-for-portfolio-site' },
      { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:role/cdk-${Qualifier}-*' },
      { 'Fn::Sub': 'arn:${AWS::Partition}:iam::${AWS::AccountId}:oidc-provider/token.actions.githubusercontent.com' },
    ]);
  });
});
