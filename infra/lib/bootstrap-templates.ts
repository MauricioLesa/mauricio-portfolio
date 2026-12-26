// Research R4: the two CDK bootstrap templates, made from the one `cdk bootstrap --show-template --json`
// prints for the pinned CLI (infra/bootstrap/base.json) by the patches below. scripts/write-bootstrap-templates.ts
// writes them; infra/test/bootstrap.test.ts checks the files are exactly these patches of the base.
//
//   api.json   qualifier papi, toolkit stack CDKToolkitApi: its deploy role reaches ApiStack only, and
//              its execution role may create only the API's own resources, inside a fixed boundary.
//   site.json  the default qualifier: its deploy role may not touch the API's, the Cognito or the
//              GitHub role stacks; its execution role, and every role it creates (through the site
//              boundary), may not touch the API's resources or create a role that could.
//
// base.json itself is only checked through its GeneratedBy stamp: regenerate it, never edit it.

import { API_FUNCTION_NAME, API_IAM_PATH, API_NAME_PREFIX, API_PERMISSIONS_BOUNDARY, API_QUALIFIER } from './api-stack';
import { ORIGIN_SECRET_PARAM } from './api-origin';
import { OAUTH_COOKIE_KEYS_PARAM, OAUTH_JWKS_PARAM } from './oauth-keys';
import { API_DEPLOY_ROLE_PATH } from './github-api-deploy-stack';
import { GITHUB_OIDC_HOST } from './github-deploy-stack';
import { SITE_PERMISSIONS_BOUNDARY } from './site-boundary';
import { WEB_ADAPTER_LAYER_ARN } from './web-adapter';

/** A CloudFormation template as JSON. */
export type Template = { Resources: Record<string, { Type: string; Properties: Record<string, unknown> }> } & Record<string, unknown>;

type Statement = Record<string, unknown>;

export const API_STACK_NAME = 'ApiStack';
export const API_TOOLKIT_STACK_NAME = 'CDKToolkitApi';

/** Stacks the site's deploy role may not change: the API's, the Cognito pool's and the GitHub roles'. */
export const STACKS_DENIED_TO_SITE = [API_STACK_NAME, API_TOOLKIT_STACK_NAME, 'GithubDeployStack', 'GithubApiDeployStack', 'PortfolioAuthStack'] as const;

const sub = (value: string) => ({ 'Fn::Sub': value });
const ARN = 'arn:${AWS::Partition}';
const HERE = '${AWS::Region}:${AWS::AccountId}';
const stackArn = (name: string) => sub(`${ARN}:cloudformation:${HERE}:stack/${name}/*`);
const roleArns = sub(`${ARN}:iam::\${AWS::AccountId}:role${API_IAM_PATH}*`);
const boundaryArn = sub(`${ARN}:iam::\${AWS::AccountId}:policy/${API_PERMISSIONS_BOUNDARY}`);
const functionArns = sub(`${ARN}:lambda:${HERE}:function:${API_NAME_PREFIX}-*`);
const logGroupArns = [sub(`${ARN}:logs:${HERE}:log-group:/aws/lambda/${API_NAME_PREFIX}-*`), sub(`${ARN}:logs:${HERE}:log-group:/aws/lambda/${API_NAME_PREFIX}-*:*`)];
const apiParameterArns = sub(`${ARN}:ssm:${HERE}:parameter/${API_NAME_PREFIX}/*`);
const originSecretArn = sub(`${ARN}:ssm:${HERE}:parameter${ORIGIN_SECRET_PARAM}`);
const oauthKeyArns = [OAUTH_JWKS_PARAM, OAUTH_COOKIE_KEYS_PARAM].map((name) => sub(`${ARN}:ssm:${HERE}:parameter${name}`));
const siteBoundaryArn = sub(`${ARN}:iam::\${AWS::AccountId}:policy/${SITE_PERMISSIONS_BOUNDARY}`);
/** The bootstrap's own version parameter, `/cdk-bootstrap/<qualifier>/version`. */
const ownVersionParameterArn = sub(`${ARN}:ssm:${HERE}:parameter\${CdkBootstrapVersion}`);
const READ_PARAMETERS = ['ssm:GetParameter', 'ssm:GetParameters'];
const clusterArns = sub(`${ARN}:dsql:${HERE}:cluster/*`);
const taggedAsApi = (key: 'aws:RequestTag/project' | 'aws:ResourceTag/project') => ({ StringEquals: { [key]: API_NAME_PREFIX } });

/** A deep copy, so a patch never changes the base it was given. */
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The deploy role's inline policy statements. */
function deployRoleStatements(template: Template): Statement[] {
  const policies = template.Resources.DeploymentActionRole!.Properties.Policies as Array<{ PolicyDocument: { Statement: Statement[] } }>;
  return policies[0]!.PolicyDocument.Statement;
}

/** The API runtime's ceiling: whatever a role in ApiStack is given, it can do no more than this. */
function apiBoundary(): Statement[] {
  return [
    { Sid: 'OwnLogs', Effect: 'Allow', Action: ['logs:CreateLogStream', 'logs:PutLogEvents'], Resource: logGroupArns },
    { Sid: 'OwnParameters', Effect: 'Allow', Action: ['ssm:GetParameter', 'ssm:GetParameters'], Resource: apiParameterArns },
    // Stage 2's database: only clusters tagged as the API's.
    {
      Sid: 'OwnDatabase',
      Effect: 'Allow',
      Action: 'dsql:DbConnect',
      Resource: clusterArns,
      Condition: taggedAsApi('aws:ResourceTag/project'),
    },
  ];
}

/** What CloudFormation may do for ApiStack: create and change the API's own resources, nothing else. */
function apiExecutionStatements(): Statement[] {
  const boundaryIs = { StringEquals: { 'iam:PermissionsBoundary': boundaryArn } };
  return [
    { Sid: 'ApiFunctions', Effect: 'Allow', Action: 'lambda:*', Resource: functionArns },
    // The Web Adapter layer, published by AWS in its own account; any version, so a bump needs no new bootstrap.
    { Sid: 'WebAdapterLayer', Effect: 'Allow', Action: 'lambda:GetLayerVersion', Resource: WEB_ADAPTER_LAYER_ARN.replace(/:\d+$/, ':*') },
    { Sid: 'ApiLogGroups', Effect: 'Allow', Action: 'logs:*', Resource: logGroupArns },
    { Sid: 'ListLogGroups', Effect: 'Allow', Action: 'logs:DescribeLogGroups', Resource: sub(`${ARN}:logs:${HERE}:log-group:*`) },
    { Sid: 'ApiParameters', Effect: 'Allow', Action: 'ssm:*', Resource: apiParameterArns },
    // Resolved when the change set is made: the origin secret's dynamic references (research R14) and
    // the stack's BootstrapVersion parameter.
    { Sid: 'ResolveParameters', Effect: 'Allow', Action: READ_PARAMETERS, Resource: [originSecretArn, ownVersionParameterArn] },
    // The DSQL cluster (T031): created only with the API's tag, then managed only while it has it. No
    // DeleteCluster: the cluster has deletion protection and is retained (AWS::DSQL::Cluster handlers).
    // CreateCluster also checks TagResource. On its own, the request-tag condition would let this role tag
    // another cluster as the API's; ApiStack is the only template this role runs, and it creates one cluster.
    { Sid: 'CreateApiDatabase', Effect: 'Allow', Action: ['dsql:CreateCluster', 'dsql:TagResource'], Resource: clusterArns, Condition: taggedAsApi('aws:RequestTag/project') },
    {
      Sid: 'ManageApiDatabase',
      Effect: 'Allow',
      Action: [
        'dsql:GetCluster',
        'dsql:GetClusterPolicy',
        'dsql:GetVpcEndpointServiceName',
        'dsql:ListTagsForResource',
        'dsql:UpdateCluster',
        'dsql:TagResource',
        'dsql:UntagResource',
      ],
      Resource: clusterArns,
      Condition: taggedAsApi('aws:ResourceTag/project'),
    },
    // DSQL creates its service-linked role with the account's first cluster.
    {
      Sid: 'DatabaseServiceRole',
      Effect: 'Allow',
      Action: 'iam:CreateServiceLinkedRole',
      Resource: sub(`${ARN}:iam::\${AWS::AccountId}:role/aws-service-role/dsql.amazonaws.com/*`),
      Condition: { StringEquals: { 'iam:AWSServiceName': 'dsql.amazonaws.com' } },
    },
    // Lambda reads the function code from the asset bucket with the caller's permissions.
    { Sid: 'ReadAssets', Effect: 'Allow', Action: ['s3:GetObject', 's3:GetObjectVersion'], Resource: sub('${StagingBucket.Arn}/*') },
    {
      Sid: 'CreateRolesWithTheBoundary',
      Effect: 'Allow',
      Action: ['iam:CreateRole', 'iam:PutRolePolicy', 'iam:AttachRolePolicy', 'iam:DetachRolePolicy', 'iam:PutRolePermissionsBoundary'],
      Resource: roleArns,
      Condition: boundaryIs,
    },
    {
      Sid: 'ManageApiRoles',
      Effect: 'Allow',
      Action: [
        'iam:GetRole',
        'iam:GetRolePolicy',
        'iam:ListRolePolicies',
        'iam:ListAttachedRolePolicies',
        'iam:ListRoleTags',
        'iam:TagRole',
        'iam:UntagRole',
        'iam:UpdateRole',
        'iam:UpdateRoleDescription',
        'iam:UpdateAssumeRolePolicy',
        'iam:DeleteRolePolicy',
        'iam:DeleteRole',
      ],
      Resource: roleArns,
    },
    // While the role does not exist, IAM cannot know its path and checks these calls against the ARN
    // without it: CloudFormation's GetRole before CreateRole, and DeleteRole when a failed create rolls back.
    // Role names are unique whatever the path, so this ARN never names a different role of the API's.
    {
      Sid: 'LookUpTheServerRoleBeforeItExists',
      Effect: 'Allow',
      Action: ['iam:GetRole', 'iam:DeleteRole'],
      Resource: sub(`${ARN}:iam::\${AWS::AccountId}:role/${API_FUNCTION_NAME}`),
    },
    { Sid: 'PassApiRolesToLambda', Effect: 'Allow', Action: 'iam:PassRole', Resource: roleArns, Condition: { StringEquals: { 'iam:PassedToService': 'lambda.amazonaws.com' } } },
    {
      Sid: 'KeepTheBoundary',
      Effect: 'Deny',
      Action: ['iam:CreatePolicyVersion', 'iam:SetDefaultPolicyVersion', 'iam:DeletePolicyVersion', 'iam:DeletePolicy'],
      Resource: boundaryArn,
    },
    { Sid: 'NeverRemoveABoundary', Effect: 'Deny', Action: 'iam:DeleteRolePermissionsBoundary', Resource: '*' },
  ];
}

/** api.json: the base with the API's deploy role, execution policy and boundary. */
export function apiBootstrapTemplate(base: Template): Template {
  const template = copy(base);
  const statements = deployRoleStatements(template);
  const scoped = (sid: string, keep: (action: string) => boolean, resource: unknown) => {
    const statement = statements.find((candidate) => candidate.Sid === sid)!;
    const actions = statement.Action as string[];
    return { ...statement, Action: actions.filter(keep), Resource: resource };
  };
  const patched = statements
    // Stack refactoring and cross-account pipelines: not used by the API.
    .filter((statement) => !['Refactor', 'PipelineCrossAccountArtifactsBucket', 'PipelineCrossAccountArtifactsKey'].includes(statement.Sid as string))
    .flatMap((statement) => {
      if (statement.Sid === 'DeployPermissions') return [scoped('DeployPermissions', () => true, stackArn(API_STACK_NAME))];
      if (statement.Sid === 'CliPermissions') {
        return [
          scoped('CliPermissions', (action) => action.startsWith('cloudformation:'), stackArn(API_STACK_NAME)),
          { Sid: 'WhoAmI', Effect: 'Allow', Action: 'sts:GetCallerIdentity', Resource: '*' },
        ];
      }
      // Whichever role CloudFormation resolves parameters with, both can read them: the execution role through ApiParameters.
      if (statement.Sid === 'ReadVersion') return [{ ...statement, Resource: [...(statement.Resource as unknown[]), originSecretArn, ...oauthKeyArns] }];
      return [statement];
    });
  statements.splice(0, statements.length, ...patched);

  const execution = template.Resources.CloudFormationExecutionRole!.Properties;
  delete execution.ManagedPolicyArns;
  execution.Policies = [{ PolicyName: 'portfolio-api-execution', PolicyDocument: { Version: '2012-10-17', Statement: apiExecutionStatements() } }];

  template.Resources.BoundaryForPortfolioApi = {
    Type: 'AWS::IAM::ManagedPolicy',
    Properties: {
      ManagedPolicyName: API_PERMISSIONS_BOUNDARY,
      Description: `Permissions boundary of every role in ${API_STACK_NAME} (${API_FUNCTION_NAME})`,
      PolicyDocument: { Version: '2012-10-17', Statement: apiBoundary() },
    },
  };
  // Created before the execution role can be used, so no ApiStack role can exist without it.
  (template.Resources.CloudFormationExecutionRole as Record<string, unknown>).DependsOn = 'BoundaryForPortfolioApi';
  return template;
}

/**
 * What the site chain may never do: the site execution role's guardrail (AdministratorAccess stays) and,
 * with an allow of everything else, the boundary of every role the site creates.
 */
function siteDenies(): Statement[] {
  const papiVersionArn = sub(`${ARN}:ssm:${HERE}:parameter/cdk-bootstrap/${API_QUALIFIER}/version`);
  return [
    { Sid: 'NoApiFunctions', Effect: 'Deny', Action: 'lambda:*', Resource: functionArns },
    { Sid: 'NoApiLogs', Effect: 'Deny', Action: 'logs:*', Resource: logGroupArns },
    { Sid: 'NoApiParameters', Effect: 'Deny', Action: 'ssm:*', Resource: apiParameterArns },
    { Sid: 'NoDatabase', Effect: 'Deny', Action: 'dsql:*', Resource: '*' },
    { Sid: 'NoApiUserPool', Effect: 'Deny', Action: 'cognito-idp:*', Resource: '*', Condition: { StringEquals: { 'aws:ResourceTag/project': API_NAME_PREFIX } } },
    // The API's roles, its bootstrap's roles and its GitHub deploy role: the site may neither change
    // nor assume them (the bootstrap roles trust the whole account).
    {
      Sid: 'NoApiRoles',
      Effect: 'Deny',
      Action: ['iam:*', 'sts:*'],
      Resource: [
        roleArns,
        boundaryArn,
        sub(`${ARN}:iam::\${AWS::AccountId}:role/cdk-${API_QUALIFIER}-*`),
        sub(`${ARN}:iam::\${AWS::AccountId}:role${API_DEPLOY_ROLE_PATH}*`),
      ],
    },
    // The API's asset bucket and repository: a file put there would run as the API on its next deploy.
    {
      Sid: 'NoApiAssets',
      Effect: 'Deny',
      Action: ['s3:*', 'ecr:*'],
      Resource: [
        sub(`${ARN}:s3:::cdk-${API_QUALIFIER}-*`),
        sub(`${ARN}:s3:::cdk-${API_QUALIFIER}-*/*`),
        sub(`${ARN}:ecr:${HERE}:repository/cdk-${API_QUALIFIER}-*`),
      ],
    },
    // The site reads the origin secret (its CloudFront header) but may not change it, nor the API bootstrap's version.
    { Sid: 'OriginSecretReadOnly', Effect: 'Deny', NotAction: READ_PARAMETERS, Resource: [originSecretArn, papiVersionArn] },
    { Sid: 'NoApiSecrets', Effect: 'Deny', Action: 'secretsmanager:*', Resource: sub(`${ARN}:secretsmanager:${HERE}:secret:${API_NAME_PREFIX}/*`) },
    // CloudFormation runs a stack with the role stored on it, needing no PassRole: so neither the site's
    // execution role nor any role it creates may act on the API's, Cognito's or the GitHub roles' stacks.
    { Sid: 'NoOtherStacks', Effect: 'Deny', Action: 'cloudformation:*', Resource: STACKS_DENIED_TO_SITE.map(stackArn) },
    // Every role the site creates or changes carries the site boundary, so it inherits these denies.
    {
      Sid: 'RolesOnlyWithTheSiteBoundary',
      Effect: 'Deny',
      Action: ['iam:CreateRole', 'iam:PutRolePermissionsBoundary', 'iam:PutRolePolicy', 'iam:AttachRolePolicy'],
      Resource: '*',
      Condition: { StringNotEquals: { 'iam:PermissionsBoundary': siteBoundaryArn } },
    },
    // IAM is an allow list: managing roles (bounded above) and reading. No users, keys, groups, policy
    // versions, identity providers or boundary removal. sts is listed because it acts on role ARNs.
    {
      Sid: 'OnlyRoleManagement',
      Effect: 'Deny',
      NotAction: [
        'iam:Get*',
        'iam:List*',
        'iam:CreateServiceLinkedRole',
        'iam:PassRole',
        'iam:CreateRole',
        'iam:DeleteRole',
        'iam:UpdateRole',
        'iam:UpdateRoleDescription',
        'iam:UpdateAssumeRolePolicy',
        'iam:TagRole',
        'iam:UntagRole',
        'iam:PutRolePolicy',
        'iam:DeleteRolePolicy',
        'iam:AttachRolePolicy',
        'iam:DetachRolePolicy',
        'iam:PutRolePermissionsBoundary',
        'sts:*',
      ],
      Resource: sub('arn:${AWS::Partition}:iam::*'),
    },
    // Identity Center, the organization and the account: routes to administrator access outside IAM.
    { Sid: 'NoAccountAdmin', Effect: 'Deny', Action: ['sso:*', 'sso-directory:*', 'identitystore:*', 'organizations:*', 'account:*'], Resource: '*' },
    // The boundary itself, the site bootstrap's own roles (this guardrail) and the GitHub OIDC provider.
    {
      Sid: 'KeepTheSiteLimits',
      Effect: 'Deny',
      Action: 'iam:*',
      Resource: [
        siteBoundaryArn,
        sub(`${ARN}:iam::\${AWS::AccountId}:role/cdk-\${Qualifier}-*`),
        sub(`${ARN}:iam::\${AWS::AccountId}:oidc-provider/${GITHUB_OIDC_HOST}`),
      ],
    },
  ];
}

/** site.json: the base, plus the deny on the other stacks, the guardrail and the site boundary. */
export function siteBootstrapTemplate(base: Template): Template {
  const template = copy(base);
  deployRoleStatements(template).push({
    Sid: 'NotTheOtherStacks',
    Effect: 'Deny',
    Action: 'cloudformation:*',
    Resource: STACKS_DENIED_TO_SITE.map(stackArn),
  });
  template.Resources.CloudFormationExecutionRole!.Properties.Policies = [
    { PolicyName: 'not-the-api', PolicyDocument: { Version: '2012-10-17', Statement: siteDenies() } },
  ];
  template.Resources.BoundaryForPortfolioSite = {
    Type: 'AWS::IAM::ManagedPolicy',
    Properties: {
      ManagedPolicyName: SITE_PERMISSIONS_BOUNDARY,
      Description: 'Permissions boundary of every role the site deploys: anything but the API resources',
      PolicyDocument: { Version: '2012-10-17', Statement: [{ Sid: 'Everything', Effect: 'Allow', Action: '*', Resource: '*' }, ...siteDenies()] },
    },
  };
  (template.Resources.CloudFormationExecutionRole as Record<string, unknown>).DependsOn = 'BoundaryForPortfolioSite';
  return template;
}

/** The qualifier and toolkit stack each template is bootstrapped with (docs/deploy-api.md). */
export const BOOTSTRAPS = {
  api: { qualifier: API_QUALIFIER, toolkitStackName: API_TOOLKIT_STACK_NAME, build: apiBootstrapTemplate },
  site: { qualifier: undefined, toolkitStackName: 'CDKToolkit', build: siteBootstrapTemplate },
} as const;
