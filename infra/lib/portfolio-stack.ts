import * as path from 'node:path';
import {
  Annotations,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  StackProps,
  aws_cloudfront as cloudfront,
  aws_cloudfront_origins as origins,
  aws_dynamodb as dynamodb,
  aws_iam as iam,
  aws_lambda as lambda,
  aws_logs as logs,
  aws_s3 as s3,
  aws_s3_assets as s3assets,
  aws_s3_deployment as s3deploy,
  custom_resources as cr,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { ORIGIN_SECRET_HEADER, originSecretValue } from './api-origin';
import { MonthlyBudget } from './budget';
import { applySiteBoundary } from './site-boundary';
import { WEB_ADAPTER_LAYER_ARN } from './web-adapter';

const REPO_ROOT = path.resolve(__dirname, '..', '..');

/** Option A (2026-11-23): the Anthropic API key, a SecureString created by hand with the AWS CLI. */
const ANTHROPIC_KEY_PARAM = '/portfolio/anthropic-api-key';

/** T056: the HMAC key for visitor hashes, a SecureString created by hand like the API key. */
const VISITOR_HASH_SECRET_PARAM = '/portfolio/visitor-hash-secret';

/** Defaults from .env.example (FR-020). */
const APP_LIMITS = {
  RATE_LIMIT_CHAT_PER_HOUR: '20',
} as const;

/**
 * Assistant settings, set at deploy time from environment variables (infra/bin/portfolio.ts) so
 * the provider, model and spending caps are not written in this public repo. The only secret, the
 * API key, is never in the template: the function reads it from SSM at runtime.
 */
export interface AssistantSettings {
  readonly provider: string;
  readonly modelId: string;
  readonly effort: string;
  readonly spendCapDailyUsd: string;
  readonly spendCapMonthlyUsd: string;
}

/** Where the API (ApiStack, deployed on its own) is reached; set both after its first deploy. */
export interface ApiOriginSettings {
  /** The API function URL host, ApiStack's `ApiOriginDomain` output. */
  readonly originDomain: string;
  /** The SSM parameter version of the origin secret CloudFront sends (api-origin.ts). */
  readonly originSecretVersion: number;
}

/** CloudFront viewer headers the API reads at sign-in (apps/api/src/auth/adapters/inbound/http/client-location-headers.ts). */
export const API_VIEWER_HEADERS = ['CloudFront-Viewer-Address', 'CloudFront-Viewer-Country', 'CloudFront-Viewer-Country-Region', 'CloudFront-Viewer-City'] as const;

/**
 * The site-root addresses where MCP clients find the OAuth server (apps/api/src/auth/adapters/inbound/http/oauth-discovery.ts).
 * Exact paths, so every other /.well-known path stays on the site.
 */
export const OAUTH_DISCOVERY_PATHS = [
  '/.well-known/oauth-protected-resource/api/mcp/workspace',
  '/.well-known/oauth-authorization-server/api/auth/oauth',
  '/.well-known/openid-configuration/api/auth/oauth',
] as const;

/** The MCP endpoint's paths, which get their own origin request policy. */
export const MCP_PATH_PATTERN = '/api/mcp/*';

/** The headers an MCP request needs at the API: the Streamable HTTP ones and the trace context, and no cookie or viewer header. */
export const MCP_FORWARDED_HEADERS = ['Origin', 'Content-Type', 'Accept', 'Mcp-Protocol-Version', 'Mcp-Method', 'Mcp-Name', 'traceparent'] as const;

/** The API paths CloudFront sends to the API origin; everything else under /api/ (the assistant's /api/chat) stays on the site. */
export const API_PATH_PATTERNS = ['/api/v1/*', '/api/auth/*', MCP_PATH_PATTERN, '/api/health', ...OAUTH_DISCOVERY_PATHS] as const;

/** The admin shell's path pattern, never cached (FR-012, SR-04). */
export const ADMIN_PATH_PATTERN = '/admin*';

/** Next.js's RSC query parameter, a hash of the router headers; the page cache key holds it. */
const NEXT_RSC_QUERY_PARAM = '_rsc';

/** Next.js router headers that select the response variant; the page cache key holds them. */
const NEXT_ROUTER_CACHE_KEY_HEADERS = ['rsc', 'next-router-prefetch'] as const;

/** Next.js router headers that only shape an RSC response, so they reach the origin outside the page cache key. */
const NEXT_ROUTER_UNKEYED_HEADERS = ['next-router-state-tree', 'next-router-segment-prefetch', 'next-url'] as const;

export interface PortfolioStackProps extends StackProps {
  readonly assistant: AssistantSettings;
  /** Recipient of the monthly budget alerts (FR-033). */
  readonly budgetAlertEmail: string;
  /**
   * Canonical site URL, set as NEXT_PUBLIC_SITE_URL on the function. It can't be read from the
   * distribution here (the distribution depends on the function URL, so that would be a cycle),
   * so it comes from CDK context `siteUrl` (or `https://<DOMAIN_NAME>`). Omitted when unknown.
   */
  readonly siteUrl?: string;
  /**
   * Reserved concurrency for the server function: the cost brake from research.md R5 (default 10).
   * 0 reserves nothing: only for an account whose Lambda concurrency quota is 10, where no function can
   * reserve any because AWS keeps 10 unreserved (the whole account is then capped at 10 anyway).
   */
  readonly reservedConcurrency?: number;
  /** Absent until the API is deployed: the distribution then has no API routes. */
  readonly api?: ApiOriginSettings;
  /** Lambda code: a zip written by `npm run package:lambda`. Overridable for tests. */
  readonly lambdaCodePath?: string;
  /** Next.js build output `.next/static`. Overridable for tests. */
  readonly nextStaticDir?: string;
}

export class PortfolioStack extends Stack {
  readonly table: dynamodb.Table;
  readonly staticBucket: s3.Bucket;
  readonly serverFunction: lambda.Function;
  readonly functionUrl: lambda.FunctionUrl;
  readonly distribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props: PortfolioStackProps) {
    super(scope, id, props);
    applySiteBoundary(this);

    // --- T031: DynamoDB table (data-model.md) --------------------------------------------------
    this.table = new dynamodb.Table(this, 'Table', {
      tableName: 'Portfolio',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: false },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // --- T113: static assets bucket ------------------------------------------------------------
    this.staticBucket = new s3.Bucket(this, 'StaticBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      // RETAIN avoids the auto-delete custom resource (an extra Lambda with broad S3 rights).
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // No CV bucket: the CV PDF is public (public/cv.pdf, in the function code). The old CvBucket was
    // RETAIN, so it may still exist in the account until deleted by hand (docs/deploy.md, "The CV PDF").

    // --- T114: Lambda function + URL -----------------------------------------------------------
    // Analysis G3 (2026-11-14): 30-day retention, matching the spec's 30-day log promise.
    const logGroup = new logs.LogGroup(this, 'ServerLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const environment: Record<string, string> = {
      // Lambda Web Adapter: required with the layer and zip packaging, or the function won't start.
      AWS_LAMBDA_EXEC_WRAPPER: '/opt/bootstrap',
      AWS_LWA_INVOKE_MODE: 'response_stream',
      AWS_LWA_PORT: '3000',
      // T116: app configuration.
      AWS_MODE: 'real',
      DYNAMO_TABLE_NAME: this.table.tableName,
      // The provider is a config choice (option A, 2026-11-23); values come from deploy-time env.
      CHAT_PROVIDER: props.assistant.provider,
      CHAT_MODEL_ID: props.assistant.modelId,
      CHAT_EFFORT: props.assistant.effort,
      SPEND_CAP_DAILY_USD: props.assistant.spendCapDailyUsd,
      SPEND_CAP_MONTHLY_USD: props.assistant.spendCapMonthlyUsd,
      ANTHROPIC_KEY_PARAM,
      VISITOR_HASH_SECRET_PARAM,
      ...APP_LIMITS,
    };
    if (props.siteUrl) environment.NEXT_PUBLIC_SITE_URL = props.siteUrl;

    const reservedConcurrency = props.reservedConcurrency ?? 10;
    if (!Number.isInteger(reservedConcurrency) || reservedConcurrency < 0) {
      throw new Error(`reservedConcurrency must be a whole number >= 0 (got ${reservedConcurrency})`);
    }

    const lambdaAsset = new s3assets.Asset(this, 'ServerCode', {
      path: props.lambdaCodePath ?? path.join(REPO_ROOT, 'infra', '.build', 'lambda.zip'),
    });
    const nextStaticAsset = new s3assets.Asset(this, 'NextStatic', {
      path: props.nextStaticDir ?? path.join(REPO_ROOT, 'apps', 'web', '.next', 'static'),
    });

    this.serverFunction = new lambda.Function(this, 'ServerFunction', {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 1024,
      timeout: Duration.seconds(30),
      reservedConcurrentExecutions: reservedConcurrency > 0 ? reservedConcurrency : undefined,
      handler: 'run.sh',
      code: lambda.Code.fromBucket(lambdaAsset.bucket, lambdaAsset.s3ObjectKey),
      layers: [lambda.LayerVersion.fromLayerVersionArn(this, 'WebAdapterLayer', WEB_ADAPTER_LAYER_ARN)],
      environment,
      logGroup,
    });

    // The asset's S3 key is its content hash, so new code always gets a new key and CloudFormation
    // updates the function; objectVersion isn't needed.
    Annotations.of(this).acknowledgeWarning(
      '@aws-cdk/aws-lambda:codeFromBucketObjectVersionNotSpecified',
      'Asset keys are content-hashed',
    );

    this.functionUrl = this.serverFunction.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.AWS_IAM,
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
    });

    // T116: least-privilege table access (no Scan, no BatchWrite, no table admin).
    this.serverFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:Query',
          'dynamodb:DeleteItem',
        ],
        resources: [this.table.tableArn],
      }),
    );

    // Read the two hand-made parameters (option A's API key, T056's visitor-hash key), nothing
    // else. SecureStrings made with the CLI's default key use the AWS-managed aws/ssm key, which
    // allows decryption through SSM for any principal in the account that can call GetParameter,
    // so no kms:Decrypt statement is needed (one would only be for a customer-managed key).
    // A parameter ARN is `…:parameter/portfolio/x`: formatArn adds the "/" after `parameter`, so the
    // name's own leading "/" is dropped, or the ARN would hold "//" and match nothing.
    const parameterArn = (name: string) =>
      Stack.of(this).formatArn({ service: 'ssm', resource: 'parameter', resourceName: name.slice(1) });
    this.serverFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [parameterArn(ANTHROPIC_KEY_PARAM), parameterArn(VISITOR_HASH_SECRET_PARAM)],
      }),
    );

    // --- T115: CloudFront on the default *.cloudfront.net domain -------------------------------
    const lambdaOrigin = origins.FunctionUrlOrigin.withOriginAccessControl(this.functionUrl);
    const staticOrigin = origins.S3BucketOrigin.withOriginAccessControl(this.staticBucket);

    // Pages: follow the origin's Cache-Control (default TTL 0). Arbitrary query strings are kept out
    // of the cache key (no page reads them, so `/cv?x=…` shares `/cv`'s entry), except Next's `_rsc`
    // discriminator, and the `rsc` / `next-router-prefetch` headers. Next 16's CDN guide
    // (node_modules/next/dist/docs/01-app/02-guides/cdn-caching.md) says both must reach the cache key,
    // or a cached HTML response can be served to an RSC request and break client navigation.
    const pagesCachePolicy = new cloudfront.CachePolicy(this, 'PagesCachePolicy', {
      comment: 'Pages: honour origin Cache-Control; key on path, _rsc, rsc, next-router-prefetch',
      defaultTtl: Duration.seconds(0),
      minTtl: Duration.seconds(0),
      maxTtl: Duration.days(365),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.allowList(NEXT_RSC_QUERY_PARAM),
      headerBehavior: cloudfront.CacheHeaderBehavior.allowList(...NEXT_ROUTER_CACHE_KEY_HEADERS),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
      enableAcceptEncodingGzip: true,
      enableAcceptEncodingBrotli: true,
    });

    // Never forward Host: OAC signs for the function URL's own host.
    const pagesOriginRequestPolicy = new cloudfront.OriginRequestPolicy(this, 'PagesOriginRequestPolicy', {
      comment: 'Pages: viewer address and Next router headers (not part of the cache key)',
      headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList(
        'CloudFront-Viewer-Address',
        ...NEXT_ROUTER_UNKEYED_HEADERS,
      ),
      queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.none(),
      cookieBehavior: cloudfront.OriginRequestCookieBehavior.none(),
    });

    const apiOriginRequestPolicy = new cloudfront.OriginRequestPolicy(this, 'ApiOriginRequestPolicy', {
      comment: 'API: viewer address and all query strings, no cookies',
      headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList('CloudFront-Viewer-Address'),
      queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.all(),
      cookieBehavior: cloudfront.OriginRequestCookieBehavior.none(),
    });

    // T063: the /admin shell is static and reads its data from the API in the browser, so the Next.js
    // origin needs no cookie. CachingDisabled forwards nothing itself, hence the router headers here.
    const adminOriginRequestPolicy = new cloudfront.OriginRequestPolicy(this, 'AdminOriginRequestPolicy', {
      comment: 'Admin shell: Next router headers and _rsc only, no cookies',
      headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList(
        ...NEXT_ROUTER_CACHE_KEY_HEADERS,
        ...NEXT_ROUTER_UNKEYED_HEADERS,
      ),
      queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.allowList(NEXT_RSC_QUERY_PARAM),
      cookieBehavior: cloudfront.OriginRequestCookieBehavior.none(),
    });

    const apiBehaviors = props.api ? this.apiBehaviors(props.api) : {};

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: 'Mauricio portfolio',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: lambdaOrigin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: pagesCachePolicy,
        originRequestPolicy: pagesOriginRequestPolicy,
        compress: true,
      },
      additionalBehaviors: {
        '/_next/static/*': {
          origin: staticOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          compress: true,
        },
        // The page also answers `private, no-store` (next.config.ts).
        [ADMIN_PATH_PATTERN]: {
          origin: lambdaOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: adminOriginRequestPolicy,
          compress: true,
        },
        // Ahead of /api/*: CloudFront matches behaviors in this order.
        ...apiBehaviors,
        '/api/*': {
          origin: lambdaOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: apiOriginRequestPolicy,
          compress: true,
        },
      },
    });

    // --- T116: upload static assets ------------------------------------------------------------
    // Only `/_next/static/*` is routed to S3; public/ (cv.pdf, icons) is served by the function from its zip.
    // prune: false keeps the previous build's hashed files for pages still open in a browser.
    const nextStaticDeployment = new s3deploy.BucketDeployment(this, 'DeployNextStatic', {
      sources: [s3deploy.Source.bucket(nextStaticAsset.bucket, nextStaticAsset.s3ObjectKey)],
      destinationBucket: this.staticBucket,
      destinationKeyPrefix: '_next/static/',
      cacheControl: [s3deploy.CacheControl.fromString('public, max-age=31536000, immutable')],
      prune: false,
    });

    // Invalidate '/*' once per new build, after the function code and the hashed assets are in place.
    // A changed public/cv.pdf is a new function build, so CloudFront never serves the old PDF after a deploy.
    // Not BucketDeployment's `distribution` option: that grants cloudfront:CreateInvalidation on
    // Resource "*". This call is scoped to this distribution only.
    const buildHash = `${lambdaAsset.assetHash.slice(0, 16)}-${nextStaticAsset.assetHash.slice(0, 16)}`;
    const invalidate: cr.AwsSdkCall = {
      service: 'CloudFront',
      action: 'createInvalidation',
      parameters: {
        DistributionId: this.distribution.distributionId,
        InvalidationBatch: { CallerReference: buildHash, Paths: { Quantity: 1, Items: ['/*'] } },
      },
      physicalResourceId: cr.PhysicalResourceId.of(buildHash),
    };
    const invalidation = new cr.AwsCustomResource(this, 'InvalidateDistribution', {
      onCreate: invalidate,
      onUpdate: invalidate,
      installLatestAwsSdk: false,
      policy: cr.AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({
          actions: ['cloudfront:CreateInvalidation'],
          resources: [this.distribution.distributionArn],
        }),
      ]),
    });
    invalidation.node.addDependency(nextStaticDeployment, this.serverFunction);

    new CfnOutput(this, 'SiteUrl', {
      description: 'CloudFront default URL. Pass it back as -c siteUrl=... to set NEXT_PUBLIC_SITE_URL.',
      value: `https://${this.distribution.distributionDomainName}`,
    });
    new CfnOutput(this, 'ServerFunctionName', { value: this.serverFunction.functionName });

    // --- T032: budget alerts -------------------------------------------------------------------
    new MonthlyBudget(this, 'MonthlyBudget', { alertEmail: props.budgetAlertEmail });
  }

  /** T019, T020: the API behaviors, never cached, all methods, forwarding only what the API reads (FR-012, SR-04). */
  private apiBehaviors(api: ApiOriginSettings): Record<string, cloudfront.BehaviorOptions> {
    if (!/^[a-z0-9]+\.lambda-url\.[a-z0-9-]+\.on\.aws$/.test(api.originDomain)) {
      throw new Error(`apiOriginDomain must be a Lambda function URL host (got ${api.originDomain})`);
    }
    // No origin access control: CloudFront's secret header is the API's proof of origin (open question H(b)).
    const origin = new origins.HttpOrigin(api.originDomain, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      customHeaders: { [ORIGIN_SECRET_HEADER]: originSecretValue(api.originSecretVersion) },
    });

    // CloudFront refuses a header in the key of a policy whose TTLs are all 0, so the maximum is 1 s;
    // the API answers `no-store`, which CloudFront honours with a minimum TTL of 0 (research R2).
    // Authorization is in the key because that is the only way CloudFront passes it on GET and HEAD.
    const cachePolicy = new cloudfront.CachePolicy(this, 'ApiServerCachePolicy', {
      comment: 'API: never cached; Authorization in the key so it reaches the API on every method',
      minTtl: Duration.seconds(0),
      defaultTtl: Duration.seconds(0),
      maxTtl: Duration.seconds(1),
      headerBehavior: cloudfront.CacheHeaderBehavior.allowList('Authorization'),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.none(),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
    });
    // Never Host: the function URL answers only to its own host name. The viewer headers are set by
    // CloudFront; the API stores them on admin sign-ins only and never logs them (FR-056).
    const originRequestPolicy = new cloudfront.OriginRequestPolicy(this, 'ApiServerOriginRequestPolicy', {
      comment: 'API: session cookies, query strings and the headers the API reads',
      headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList(
        'Origin',
        'Content-Type',
        'Accept',
        'X-CSRF-Token',
        'Mcp-Protocol-Version',
        ...API_VIEWER_HEADERS,
      ),
      queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.all(),
      cookieBehavior: cloudfront.OriginRequestCookieBehavior.all(),
    });

    // MCP clients send a bearer, never a cookie, so the MCP routes get only their own headers. Authorization still
    // reaches the API through the shared cache policy's key, and the origin secret through the shared origin.
    const mcpOriginRequestPolicy = new cloudfront.OriginRequestPolicy(this, 'McpOriginRequestPolicy', {
      comment: 'MCP: the Streamable HTTP and trace headers only, no cookies or query strings',
      headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList(...MCP_FORWARDED_HEADERS),
      queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.none(),
      cookieBehavior: cloudfront.OriginRequestCookieBehavior.none(),
    });

    const behavior: cloudfront.BehaviorOptions = {
      origin,
      // No redirect: a redirected POST loses its body, so plain http is refused instead.
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy,
      originRequestPolicy,
      compress: true,
    };
    return Object.fromEntries(
      API_PATH_PATTERNS.map((pattern) => [pattern, pattern === MCP_PATH_PATTERN ? { ...behavior, originRequestPolicy: mcpOriginRequestPolicy } : behavior]),
    );
  }
}
