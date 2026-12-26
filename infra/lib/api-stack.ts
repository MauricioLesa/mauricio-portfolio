import * as path from 'node:path';
import {
  Annotations,
  CfnOutput,
  DefaultStackSynthesizer,
  Duration,
  Fn,
  RemovalPolicy,
  Stack,
  Tags,
  Validations,
  type StackProps,
  aws_dsql as dsql,
  aws_iam as iam,
  aws_lambda as lambda,
  aws_logs as logs,
  aws_s3_assets as s3assets,
} from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { originSecretValue } from './api-origin';
import { oauthKeyEnvironment, type OAuthKeyVersions } from './oauth-keys';
import { WEB_ADAPTER_LAYER_ARN } from './web-adapter';

const REPO_ROOT = path.resolve(__dirname, '..', '..');

/** Bootstrap qualifier of the API's own CDK bootstrap (research R4), so its deploy roles reach only this stack. */
export const API_QUALIFIER = 'papi';

/** Name prefix and IAM path of every API resource; the API's deploy permissions are scoped to them (research R4). */
export const API_NAME_PREFIX = 'portfolio-api';
export const API_FUNCTION_NAME = `${API_NAME_PREFIX}-server`;
export const API_IAM_PATH = `/${API_NAME_PREFIX}/`;

/** Permissions boundary every API role must carry; created by the API bootstrap (infra/bootstrap/api.yaml). */
export const API_PERMISSIONS_BOUNDARY = 'boundary-for-portfolio-api';

/** Port the NestJS server listens on inside the function; the Web Adapter forwards requests to it. */
const SERVER_PORT = '4000';

/** Where the API reaches Cognito; all set, or the API's auth answers fail closed (apps/api/src/config). The database is this stack's. */
export interface ApiAuthSettings {
  readonly cognitoDomain: string;
  readonly cognitoIssuer: string;
  readonly cognitoClientId: string;
  readonly cognitoRedirectUri: string;
}

/** The SSM parameter versions of the origin secret the API accepts: the current one, and the one before during a rotation. */
export interface OriginSecretVersions {
  readonly current: number;
  readonly previous?: number;
}

export interface ApiStackProps extends StackProps {
  /** The site's origin (`https://host`), the only origin cookie-authenticated writes may come from. */
  readonly siteOrigin: string;
  readonly originSecretVersions: OriginSecretVersions;
  /** Absent until the Cognito stack exists; the API then refuses every sign-in and every protected route. */
  readonly auth?: ApiAuthSettings;
  /** Absent until the owner stores the OAuth keys; the OAuth server then stays off. */
  readonly oauthKeyVersions?: OAuthKeyVersions;
  /** The git commit the health route reports. */
  readonly commit?: string;
  /**
   * Reserved concurrency (FR-067), from 1: the function URL is public, so a flood of refused requests
   * must not take the site's executions. Needs the account's concurrency quota raised first (AWS keeps 10 unreserved).
   */
  readonly reservedConcurrency: number;
  /** Lambda code: a zip written by `npm run package:api-lambda`. Overridable for tests. */
  readonly lambdaCodePath?: string;
}

/** The API: one Lambda function behind a function URL that only CloudFront's secret header gets past, and its DSQL cluster. */
export class ApiStack extends Stack {
  readonly serverFunction: lambda.Function;
  readonly functionUrl: lambda.FunctionUrl;
  readonly cluster: dsql.CfnCluster;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, { synthesizer: new DefaultStackSynthesizer({ qualifier: API_QUALIFIER }), ...props });
    Tags.of(this).add('project', API_NAME_PREFIX);

    if (!/^https:\/\/[^/]+$/.test(props.siteOrigin)) throw new Error(`siteOrigin must be https://<host> (got ${props.siteOrigin})`);
    const { reservedConcurrency } = props;
    if (!Number.isInteger(reservedConcurrency) || reservedConcurrency < 1) {
      throw new Error(`reservedConcurrency must be a whole number from 1 (got ${reservedConcurrency})`);
    }

    // FR-056: 30-day retention, like the site's logs.
    const logGroup = new logs.LogGroup(this, 'ServerLogs', {
      logGroupName: `/aws/lambda/${API_FUNCTION_NAME}`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Only writing its own logs. No managed policy, and the boundary caps it even if a statement is added later.
    const role = new iam.Role(this, 'ServerRole', {
      roleName: API_FUNCTION_NAME,
      path: API_IAM_PATH,
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      permissionsBoundary: iam.ManagedPolicy.fromManagedPolicyName(this, 'Boundary', API_PERMISSIONS_BOUNDARY),
      description: 'Execution role of the portfolio API function',
    });
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
        resources: [logGroup.logGroupArn],
      }),
    );

    // Sessions and the audit log (research R10). Kept if the stack is deleted, and protected from deletion;
    // tagged by Tags.of(this) above, which the API boundary's DbConnect and the bootstrap's DSQL statements require.
    this.cluster = new dsql.CfnCluster(this, 'Database', { deletionProtectionEnabled: true });
    this.cluster.applyRemovalPolicy(RemovalPolicy.RETAIN);
    // Connects as the database role `api` only, never as admin: the migrations run with their own role (FR-052, SR-08).
    role.addToPolicy(new iam.PolicyStatement({ actions: ['dsql:DbConnect'], resources: [this.cluster.attrResourceArn] }));

    const secrets = props.originSecretVersions;
    const environment: Record<string, string> = {
      // Lambda Web Adapter: required with the layer and zip packaging, or the function won't start.
      AWS_LAMBDA_EXEC_WRAPPER: '/opt/bootstrap',
      AWS_LWA_PORT: SERVER_PORT,
      AWS_LWA_READINESS_CHECK_PATH: '/api/health',
      PORT: SERVER_PORT,
      SITE_ORIGIN: props.siteOrigin,
      COMMIT: props.commit ?? 'unknown',
      ORIGIN_SECRET: originSecretValue(secrets.current),
      ...(secrets.previous === undefined ? {} : { ORIGIN_SECRET_PREVIOUS: originSecretValue(secrets.previous) }),
      ...(props.auth
        ? {
            COGNITO_DOMAIN: props.auth.cognitoDomain,
            COGNITO_ISSUER: props.auth.cognitoIssuer,
            COGNITO_CLIENT_ID: props.auth.cognitoClientId,
            COGNITO_REDIRECT_URI: props.auth.cognitoRedirectUri,
            DSQL_ENDPOINT: this.cluster.attrEndpoint,
          }
        : {}),
      ...oauthKeyEnvironment(props.oauthKeyVersions),
    };

    const code = new s3assets.Asset(this, 'ServerCode', {
      path: props.lambdaCodePath ?? path.join(REPO_ROOT, 'infra', '.build', 'api.zip'),
    });

    this.serverFunction = new lambda.Function(this, 'ServerFunction', {
      functionName: API_FUNCTION_NAME,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      timeout: Duration.seconds(30),
      reservedConcurrentExecutions: reservedConcurrency,
      handler: 'run.sh',
      code: lambda.Code.fromBucket(code.bucket, code.s3ObjectKey),
      layers: [lambda.LayerVersion.fromLayerVersionArn(this, 'WebAdapterLayer', WEB_ADAPTER_LAYER_ARN)],
      role,
      environment,
      logGroup,
    });

    // cdk-nag (SR-08): Node 24 is newer.
    Validations.of(this.serverFunction).acknowledge({
      id: 'AwsSolutions-L1',
      reason: 'Node 22, like the site function and CI; both move to a newer runtime together',
    });

    // The asset's S3 key is its content hash, so new code always gets a new key; objectVersion isn't needed.
    Annotations.of(this).acknowledgeWarning(
      '@aws-cdk/aws-lambda:codeFromBucketObjectVersionNotSpecified',
      'Asset keys are content-hashed',
    );

    // Public at the network level by design (open question H(b)): the API answers 403 to any request
    // without CloudFront's secret header, before reading the body or running a route.
    this.functionUrl = this.serverFunction.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });

    new CfnOutput(this, 'ApiOriginDomain', {
      description: 'The function URL host. Pass it to the site deploy as -c apiOriginDomain=...',
      value: Fn.select(2, Fn.split('/', this.functionUrl.url)),
    });
    new CfnOutput(this, 'ServerFunctionName', { value: this.serverFunction.functionName });
    // The migrate job needs these three (docs/deploy-api.md); none is secret.
    new CfnOutput(this, 'ClusterArn', { value: this.cluster.attrResourceArn, description: 'Pass to GithubApiDeployStack as -c apiClusterArn=...' });
    new CfnOutput(this, 'ClusterEndpoint', { value: this.cluster.attrEndpoint, description: 'DSQL_ENDPOINT of the "AWS migrate database" environment' });
    new CfnOutput(this, 'ServerRoleArn', { value: role.roleArn, description: 'API_ROLE_ARN of the "AWS migrate database" environment' });
  }
}
