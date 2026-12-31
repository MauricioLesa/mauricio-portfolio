import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App, aws_cloudfront as cloudfront } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_PATH_PATTERN, API_PATH_PATTERNS, API_VIEWER_HEADERS, MCP_PATH_PATTERN, OAUTH_DISCOVERY_PATHS, PortfolioStack, type PortfolioStackProps } from '../lib/portfolio-stack';
import { AUTHORIZATION_SERVER_METADATA_PATHS, PROTECTED_RESOURCE_METADATA_PATH } from '../../apps/api/src/auth/adapters/inbound/http/oauth-discovery';

type Resource = { Type: string; Properties?: Record<string, unknown> };
type Statement = { Action?: unknown; Resource?: unknown; NotAction?: unknown };

/** The API function URL host given to the stack synthesized with the API routes. */
const API_DOMAIN = 'abc123def.lambda-url.us-east-2.on.aws';

let workDir: string;
let template: Template;
let withApi: Template;
let buildDirs: { lambdaCodePath: string; nextStaticDir: string };

beforeAll(() => {
  // Stand-ins for the build output, so the tests don't need `next build` or `package:lambda`.
  workDir = mkdtempSync(join(tmpdir(), 'portfolio-stack-'));
  const lambdaDir = join(workDir, 'lambda');
  const nextStatic = join(workDir, 'static');
  for (const dir of [lambdaDir, nextStatic]) mkdirSync(dir);
  writeFileSync(join(lambdaDir, 'run.sh'), '#!/bin/bash\nexec node server.js\n');
  writeFileSync(join(nextStatic, 'app.js'), '');

  buildDirs = { lambdaCodePath: lambdaDir, nextStaticDir: nextStatic };
  template = synth();
  withApi = synth({ api: { originDomain: API_DOMAIN, originSecretVersion: 3 } });
  // A CDK synth takes about 5 s alone (two here) and can pass vitest's 10 s hook default when the whole suite
  // runs in parallel on a cold Windows or CI machine; a timeout here skips every test in this file.
}, 60_000);

function synth(extra: Partial<PortfolioStackProps> = {}): Template {
  const stack = new PortfolioStack(new App(), 'TestStack', {
    env: { region: 'us-east-2' },
    budgetAlertEmail: 'alerts@example.com',
    assistant: { provider: 'fake', modelId: 'test-model', effort: 'low', spendCapDailyUsd: '1', spendCapMonthlyUsd: '2' },
    ...buildDirs,
    ...extra,
  });
  return Template.fromStack(stack);
}

afterAll(() => rmSync(workDir, { recursive: true, force: true }));

function resourcesOf(type: string): Resource[] {
  return Object.values(template.findResources(type)) as Resource[];
}

function policyStatements(): Statement[] {
  const fromPolicies = resourcesOf('AWS::IAM::Policy').flatMap(
    (p) => ((p.Properties?.PolicyDocument as { Statement: Statement[] }).Statement),
  );
  const fromRoles = resourcesOf('AWS::IAM::Role').flatMap((r) =>
    ((r.Properties?.Policies as { PolicyDocument: { Statement: Statement[] } }[] | undefined) ?? []).flatMap(
      (p) => p.PolicyDocument.Statement,
    ),
  );
  return [...fromPolicies, ...fromRoles];
}

const asArray = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** Log fields that would record a query string, a cookie or credential header, a client address or a location derived from it (FR-056). */
const FORBIDDEN_LOG_FIELDS = ['cs-uri-query', 'cs-cookie', 'cs-headers', 'c-ip', 'x-forwarded-for', 'c-country'];

/** Every CloudFront access log in the template that could record a query string, a cookie or a client address. */
function unsafeAccessLogs(stackTemplate: Template): string[] {
  const entries = (type: string) => Object.entries(stackTemplate.findResources(type)) as Array<[string, Resource]>;
  // No field list means every field is recorded.
  const recordsForbiddenFields = (fields: unknown) => fields === undefined || asArray(fields).some((field) => FORBIDDEN_LOG_FIELDS.includes(String(field)));
  return [
    // Standard (legacy) logging has no field selection: it always records the query string and the client IP.
    ...entries('AWS::CloudFront::Distribution')
      .filter(([, d]) => (d.Properties?.DistributionConfig as { Logging?: unknown }).Logging !== undefined)
      .map(([id]) => `${id}: standard logging`),
    ...entries('AWS::CloudFront::RealtimeLogConfig').filter(([, c]) => recordsForbiddenFields(c.Properties?.Fields)).map(([id]) => `${id}: real-time log fields`),
    // Standard logging v2: a delivery without RecordFields records every field.
    ...entries('AWS::Logs::Delivery').filter(([, d]) => recordsForbiddenFields(d.Properties?.RecordFields)).map(([id]) => `${id}: delivery record fields`),
  ];
}

/** Stands for the default behavior, which has no path pattern, in the helpers below. */
const DEFAULT_PATH_PATTERN = '*';

/** AWS managed cache policies by ID, with the cookies each puts in the cache key. */
const MANAGED_CACHE_POLICY_COOKIES: Record<string, string> = {
  [cloudfront.CachePolicy.CACHING_DISABLED.cachePolicyId]: 'none',
  [cloudfront.CachePolicy.CACHING_OPTIMIZED.cachePolicyId]: 'none',
};

type CacheBehavior = {
  PathPattern: string;
  TargetOriginId: string;
  CachePolicyId: unknown;
  OriginRequestPolicyId?: unknown;
  ResponseHeadersPolicyId?: unknown;
  AllowedMethods: string[];
  ViewerProtocolPolicy: string;
};
type OriginRequestPolicyConfig = {
  HeadersConfig: { HeaderBehavior: string; Headers?: string[] };
  CookiesConfig: { CookieBehavior: string };
  QueryStringsConfig: { QueryStringBehavior: string; QueryStrings?: string[] };
};
type CachePolicyConfig = { ParametersInCacheKeyAndForwardedToOrigin: { CookiesConfig: { CookieBehavior: string } } };

type Origin = { Id: string; DomainName: string; OriginAccessControlId?: unknown; OriginCustomHeaders?: Array<{ HeaderName: string; HeaderValue: string }> };
type DistributionConfig = { DefaultCacheBehavior: Omit<CacheBehavior, 'PathPattern'>; CacheBehaviors: CacheBehavior[]; Origins: Origin[] };

/** The distribution's config in a synthesized stack. */
function distributionConfigOf(stack: Template): DistributionConfig {
  const [distribution] = Object.values(stack.findResources('AWS::CloudFront::Distribution')) as Resource[];
  return distribution!.Properties!.DistributionConfig as DistributionConfig;
}

/** Every behavior of the distribution in CloudFront's order, the default one last as DEFAULT_PATH_PATTERN. */
function behaviorsOf(stack: Template): CacheBehavior[] {
  const config = distributionConfigOf(stack);
  return [...config.CacheBehaviors, { ...config.DefaultCacheBehavior, PathPattern: DEFAULT_PATH_PATTERN }];
}

/** The behavior for one path pattern; throws when there is none. */
function behaviorOf(stack: Template, pattern: string): CacheBehavior {
  const behavior = behaviorsOf(stack).find((candidate) => candidate.PathPattern === pattern);
  if (!behavior) throw new Error(`no behavior for ${pattern}`);
  return behavior;
}

/** The resource a `{ Ref }` points to. */
function referencedResource(stack: Template, reference: { Ref: string }): Resource {
  return stack.toJSON().Resources[reference.Ref] as Resource;
}

/** The origin request policy a behavior references, or undefined when it has none. */
function originRequestPolicyOf(stack: Template, pattern: string): OriginRequestPolicyConfig | undefined {
  const reference = behaviorOf(stack, pattern).OriginRequestPolicyId as { Ref: string } | undefined;
  if (!reference) return undefined;
  return referencedResource(stack, reference).Properties!.OriginRequestPolicyConfig as OriginRequestPolicyConfig;
}

/** The cookies in a behavior's cache key, from its own policy or a known managed one; throws on an unknown managed policy. */
function cacheKeyCookiesOf(stack: Template, pattern: string): string {
  const cachePolicyId = behaviorOf(stack, pattern).CachePolicyId;
  if (typeof cachePolicyId === 'string') {
    const cookies = MANAGED_CACHE_POLICY_COOKIES[cachePolicyId];
    if (!cookies) throw new Error(`unknown managed cache policy ${cachePolicyId}`);
    return cookies;
  }
  const config = referencedResource(stack, cachePolicyId as { Ref: string }).Properties!.CachePolicyConfig as CachePolicyConfig;
  return config.ParametersInCacheKeyAndForwardedToOrigin.CookiesConfig.CookieBehavior;
}

function serverFunction(): Resource {
  const fn = resourcesOf('AWS::Lambda::Function').find((f) => f.Properties?.Handler === 'run.sh');
  if (!fn) throw new Error('server function not found');
  return fn;
}

describe('PortfolioStack', () => {
  // Research R4: the site bootstrap refuses a role without the site boundary, CDK's own included.
  it('puts the site permissions boundary on every role', () => {
    const roles = Object.values(template.findResources('AWS::IAM::Role')) as { Properties: Record<string, unknown> }[];
    expect(roles.length).toBeGreaterThan(0);
    for (const role of roles) expect(role.Properties.PermissionsBoundary).toEqual({ 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::', { Ref: 'AWS::AccountId' }, ':policy/boundary-for-portfolio-site']] });
    template.resourceCountIs('AWS::IAM::User', 0);
  });

  it('has no IAM statement with Action "*" or Resource "*"', () => {
    const statements = policyStatements();
    expect(statements.length).toBeGreaterThan(0);
    for (const s of statements) {
      expect(asArray(s.Action)).not.toContain('*');
      expect(asArray(s.Resource)).not.toContain('*');
      expect(s.NotAction).toBeUndefined();
    }
  });

  it('grants the server function only the five DynamoDB item actions on the table', () => {
    const dynamoStatements = policyStatements().filter((s) =>
      asArray(s.Action).some((a) => typeof a === 'string' && a.startsWith('dynamodb:')),
    );
    expect(dynamoStatements).toHaveLength(1);
    expect(asArray(dynamoStatements[0]!.Action).sort()).toEqual(
      ['dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query', 'dynamodb:UpdateItem'],
    );
    expect(asArray(dynamoStatements[0]!.Resource)).toHaveLength(1);
  });

  it('grants ssm:GetParameter on the API key and visitor-hash parameters only (option A, T056)', () => {
    const ssmStatements = policyStatements().filter((s) =>
      asArray(s.Action).some((a) => typeof a === 'string' && a.startsWith('ssm:')),
    );
    expect(ssmStatements).toHaveLength(1);
    expect(asArray(ssmStatements[0]!.Action)).toEqual(['ssm:GetParameter']);
    const resources = asArray(ssmStatements[0]!.Resource).map((r) => JSON.stringify(r));
    // Order-independent: each ARN ends in exactly one of the two parameter names, and both appear.
    const names = resources.map((r) => /:parameter(\/portfolio\/[a-z-]+)/.exec(r)?.[1]).sort();
    expect(names).toEqual(['/portfolio/anthropic-api-key', '/portfolio/visitor-hash-secret']);
    for (const r of resources) expect(r).not.toContain('*');
  });

  it('creates no SSM parameter and grants no KMS action: the owner makes the parameters (aws/ssm key)', () => {
    template.resourceCountIs('AWS::SSM::Parameter', 0);
    const kmsActions = policyStatements()
      .flatMap((s) => asArray(s.Action))
      .filter((a) => typeof a === 'string' && a.startsWith('kms:'));
    expect(kmsActions).toEqual([]);
  });

  it('grants no Bedrock action while the assistant uses the Anthropic API (option A)', () => {
    const bedrockActions = policyStatements()
      .flatMap((s) => asArray(s.Action))
      .filter((a) => typeof a === 'string' && a.startsWith('bedrock:'));
    expect(bedrockActions).toEqual([]);
  });

  it('blocks public access on the static bucket and enforces SSL', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }],
      },
    });
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({ Effect: 'Deny', Condition: { Bool: { 'aws:SecureTransport': 'false' } } }),
        ]),
      },
    });
  });

  it('uses an AWS_IAM, RESPONSE_STREAM function URL', () => {
    template.hasResourceProperties('AWS::Lambda::Url', { AuthType: 'AWS_IAM', InvokeMode: 'RESPONSE_STREAM' });
  });

  it('configures the function for the Lambda Web Adapter', () => {
    const props = serverFunction().Properties!;
    expect(props.Runtime).toBe('nodejs22.x');
    expect(props.Architectures).toEqual(['arm64']);
    expect(props.MemorySize).toBe(1024);
    expect(props.Timeout).toBe(30);
    expect(props.Layers).toEqual([expect.stringMatching(/:753240598075:layer:LambdaAdapterLayerArm64:\d+$/)]);
    expect((props.Environment as { Variables: Record<string, unknown> }).Variables).toMatchObject({
      AWS_LAMBDA_EXEC_WRAPPER: '/opt/bootstrap',
      AWS_LWA_INVOKE_MODE: 'response_stream',
      AWS_LWA_PORT: '3000',
      AWS_MODE: 'real',
      // The assistant settings pass through from the stack props (see synth() above).
      CHAT_PROVIDER: 'fake',
      CHAT_MODEL_ID: 'test-model',
      CHAT_EFFORT: 'low',
      ANTHROPIC_KEY_PARAM: '/portfolio/anthropic-api-key',
    });
  });

  it('reserves a concurrency of 10 by default', () => {
    expect(serverFunction().Properties!.ReservedConcurrentExecutions).toBe(10);
  });

  it('reserves nothing when reservedConcurrency is 0', () => {
    const fns = Object.values(synth({ reservedConcurrency: 0 }).findResources('AWS::Lambda::Function')) as Resource[];
    const fn = fns.find((f) => f.Properties?.Handler === 'run.sh');
    expect(fn?.Properties).toBeDefined();
    expect(fn!.Properties).not.toHaveProperty('ReservedConcurrentExecutions');
  });

  it('rejects a negative or fractional reservedConcurrency', () => {
    expect(() => synth({ reservedConcurrency: -1 })).toThrow(/reservedConcurrency/);
    expect(() => synth({ reservedConcurrency: 2.5 })).toThrow(/reservedConcurrency/);
  });

  it('keeps function logs for 30 days', () => {
    template.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 30 });
  });

  it('enables no CloudFront access log that records query strings, cookies or client addresses (FR-056)', () => {
    template.resourceCountIs('AWS::CloudFront::Distribution', 1);
    expect(unsafeAccessLogs(template)).toStrictEqual([]);
  });

  // Proves the check above can fail.
  it('the access log check flags each kind of unsafe CloudFront log', () => {
    const unsafe = Template.fromJSON({
      Resources: {
        Legacy: { Type: 'AWS::CloudFront::Distribution', Properties: { DistributionConfig: { Logging: { Bucket: 'b', IncludeCookies: false } } } },
        RealTime: { Type: 'AWS::CloudFront::RealtimeLogConfig', Properties: { Fields: ['timestamp', 'cs-uri-query'] } },
        Headers: { Type: 'AWS::CloudFront::RealtimeLogConfig', Properties: { Fields: ['timestamp', 'cs-headers'] } },
        AllFields: { Type: 'AWS::Logs::Delivery', Properties: {} },
        SafeFields: { Type: 'AWS::Logs::Delivery', Properties: { RecordFields: ['timestamp', 'sc-status'] } },
      },
    });
    expect(unsafeAccessLogs(unsafe)).toStrictEqual(['Legacy: standard logging', 'RealTime: real-time log fields', 'Headers: real-time log fields', 'AllFields: delivery record fields']);
  });

  it('creates an on-demand table with TTL "ttl"', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'Portfolio',
      BillingMode: 'PAY_PER_REQUEST',
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
      KeySchema: [
        { AttributeName: 'PK', KeyType: 'HASH' },
        { AttributeName: 'SK', KeyType: 'RANGE' },
      ],
    });
    template.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Retain' });
  });

  it('uses OAC for both CloudFront origins', () => {
    const oacTypes = resourcesOf('AWS::CloudFront::OriginAccessControl').map(
      (r) => (r.Properties!.OriginAccessControlConfig as { OriginAccessControlOriginType: string })
        .OriginAccessControlOriginType,
    );
    expect(oacTypes.sort()).toEqual(['lambda', 's3']);

    const [distribution] = resourcesOf('AWS::CloudFront::Distribution');
    const originList = (distribution!.Properties!.DistributionConfig as { Origins: Record<string, unknown>[] }).Origins;
    expect(originList).toHaveLength(2);
    for (const origin of originList) expect(origin.OriginAccessControlId).toBeDefined();
  });

  it('routes /_next/static/* to S3 and /api/* to Lambda without caching', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({ PathPattern: '/_next/static/*' }),
          Match.objectLike({
            PathPattern: '/api/*',
            CachePolicyId: cloudfront.CachePolicy.CACHING_DISABLED.cachePolicyId,
            AllowedMethods: Match.arrayWith(['POST']),
          }),
        ]),
      }),
    });
  });

  it('keys page caching on _rsc only and forwards the viewer address, never Host', () => {
    template.hasResourceProperties('AWS::CloudFront::CachePolicy', {
      CachePolicyConfig: Match.objectLike({
        DefaultTTL: 0,
        ParametersInCacheKeyAndForwardedToOrigin: Match.objectLike({
          QueryStringsConfig: { QueryStringBehavior: 'whitelist', QueryStrings: ['_rsc'] },
          HeadersConfig: { HeaderBehavior: 'whitelist', Headers: ['rsc', 'next-router-prefetch'] },
        }),
      }),
    });
    const policies = resourcesOf('AWS::CloudFront::OriginRequestPolicy');
    expect(policies).toHaveLength(3);
    for (const p of policies) {
      const headers = (
        p.Properties!.OriginRequestPolicyConfig as { HeadersConfig: { Headers: string[] } }
      ).HeadersConfig.Headers;
      expect(headers.map((h) => h.toLowerCase())).not.toContain('host');
    }
    // Pages and /api/chat need the viewer address for the visitor hash; /admin* does not.
    for (const pattern of [DEFAULT_PATH_PATTERN, '/api/*']) {
      expect(originRequestPolicyOf(template, pattern)!.HeadersConfig.Headers).toContain('CloudFront-Viewer-Address');
    }
  });

  it('has a $10 monthly budget with ACTUAL alerts at $5 and $8', () => {
    template.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({ BudgetType: 'COST', TimeUnit: 'MONTHLY', BudgetLimit: { Amount: 10, Unit: 'USD' } }),
      NotificationsWithSubscribers: [5, 8].map((threshold) => ({
        Notification: {
          NotificationType: 'ACTUAL',
          ComparisonOperator: 'GREATER_THAN',
          Threshold: threshold,
          ThresholdType: 'ABSOLUTE_VALUE',
        },
        Subscribers: [{ SubscriptionType: 'EMAIL', Address: 'alerts@example.com' }],
      })),
    });
  });

  it('has no Secrets Manager secret, VPC or NAT gateway', () => {
    template.resourceCountIs('AWS::SecretsManager::Secret', 0);
    template.resourceCountIs('AWS::EC2::VPC', 0);
    template.resourceCountIs('AWS::EC2::NatGateway', 0);
  });
});

// The CV PDF is public (public/cv.pdf, in the function code), so the stack has one bucket and the
// server function needs no S3 access.
describe('PortfolioStack S3 access', () => {
  /** The statements of the policies attached to one role (policyStatements() covers every role). */
  function roleStatements(roleId: string): Statement[] {
    return resourcesOf('AWS::IAM::Policy')
      .filter((p) => asArray(p.Properties?.Roles).some((r) => (r as { Ref?: string }).Ref === roleId))
      .flatMap((p) => (p.Properties!.PolicyDocument as { Statement: Statement[] }).Statement);
  }

  const roleOf = (fn: Resource) => (fn.Properties!.Role as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0];

  it('has one S3 bucket, the static one', () => {
    template.resourceCountIs('AWS::S3::Bucket', 1);
  });

  it('uploads only .next/static, the one prefix CloudFront routes to S3 (public/ is in the function zip)', () => {
    template.resourceCountIs('Custom::CDKBucketDeployment', 1);
    template.hasResourceProperties('Custom::CDKBucketDeployment', { DestinationBucketKeyPrefix: '_next/static/', Prune: false });
  });

  it('gives the server function no S3 permission and no CV bucket variables, but the visitor-hash parameter', () => {
    const fn = serverFunction();
    const s3Actions = roleStatements(roleOf(fn))
      .flatMap((s) => asArray(s.Action))
      .filter((a) => typeof a === 'string' && a.startsWith('s3:'));
    expect(s3Actions).toEqual([]);

    const variables = (fn.Properties!.Environment as { Variables: Record<string, unknown> }).Variables;
    expect(variables).toMatchObject({ VISITOR_HASH_SECRET_PARAM: '/portfolio/visitor-hash-secret' });
    for (const removed of ['CV_BUCKET_NAME', 'CV_OBJECT_KEY', 'RATE_LIMIT_CV_PER_HOUR']) {
      expect(variables).not.toHaveProperty(removed);
    }
  });
});

describe('PortfolioStack with the API routes (T019, T020)', () => {
  let apiOrigin: Origin;

  beforeAll(() => {
    apiOrigin = distributionConfigOf(withApi).Origins.find((origin) => origin.DomainName === API_DOMAIN)!;
  });

  it('sends exactly the API paths to the API origin, ahead of /api/*, on every method over https only', () => {
    const patterns = behaviorsOf(withApi).map((behavior) => behavior.PathPattern);
    expect(patterns.indexOf('/api/*')).toBeGreaterThan(Math.max(...API_PATH_PATTERNS.map((pattern) => patterns.indexOf(pattern))));
    for (const pattern of API_PATH_PATTERNS) {
      const behavior = behaviorOf(withApi, pattern);
      expect(behavior.TargetOriginId).toBe(apiOrigin.Id);
      expect(behavior.AllowedMethods).toEqual(expect.arrayContaining(['POST', 'PUT', 'PATCH', 'DELETE']));
      expect(behavior.ViewerProtocolPolicy).toBe('https-only');
    }
    expect(behaviorOf(withApi, '/api/*').TargetOriginId).not.toBe(apiOrigin.Id);
  });

  it('sends only the exact OAuth metadata addresses the API answers, leaving every other /.well-known path on the site', () => {
    expect([...OAUTH_DISCOVERY_PATHS]).toEqual([PROTECTED_RESOURCE_METADATA_PATH, ...AUTHORIZATION_SERVER_METADATA_PATHS]);
    const wellKnown = behaviorsOf(withApi).filter((behavior) => behavior.PathPattern.startsWith('/.well-known'));
    expect(wellKnown.map((behavior) => behavior.PathPattern)).toEqual([...OAUTH_DISCOVERY_PATHS]);
    expect(wellKnown.every((behavior) => behavior.TargetOriginId === apiOrigin.Id)).toBe(true);
    expect(behaviorsOf(template).some((behavior) => behavior.PathPattern.startsWith('/.well-known'))).toBe(false);
  });

  it('adds the origin secret from SSM by version, with no origin access control', () => {
    expect(apiOrigin.OriginAccessControlId).toBeUndefined();
    expect(apiOrigin.OriginCustomHeaders).toEqual([
      { HeaderName: 'x-origin-secret', HeaderValue: '{{resolve:ssm:/portfolio/api-origin-secret:3}}' },
    ]);
  });

  it('never caches API responses, and keys on Authorization so it reaches the API on GET', () => {
    withApi.hasResourceProperties('AWS::CloudFront::CachePolicy', {
      CachePolicyConfig: Match.objectLike({
        MinTTL: 0,
        DefaultTTL: 0,
        MaxTTL: 1,
        ParametersInCacheKeyAndForwardedToOrigin: Match.objectLike({
          HeadersConfig: { HeaderBehavior: 'whitelist', Headers: ['Authorization'] },
          CookiesConfig: { CookieBehavior: 'none' },
          QueryStringsConfig: { QueryStringBehavior: 'none' },
        }),
      }),
    });
  });

  it('forwards cookies, query strings and only the headers the API reads, never Host', () => {
    withApi.hasResourceProperties('AWS::CloudFront::OriginRequestPolicy', {
      OriginRequestPolicyConfig: Match.objectLike({
        HeadersConfig: { HeaderBehavior: 'whitelist', Headers: [
          'Origin',
          'Content-Type',
          'Accept',
          'X-CSRF-Token',
          'Mcp-Protocol-Version',
          'CloudFront-Viewer-Address',
          'CloudFront-Viewer-Country',
          'CloudFront-Viewer-Country-Region',
          'CloudFront-Viewer-City',
        ] },
        CookiesConfig: { CookieBehavior: 'all' },
        QueryStringsConfig: { QueryStringBehavior: 'all' },
      }),
    });
  });

  it('gives /api/mcp/* its own policy: the MCP and trace headers only, no cookies or query strings', () => {
    expect(originRequestPolicyOf(withApi, MCP_PATH_PATTERN)).toMatchObject({
      HeadersConfig: {
        HeaderBehavior: 'whitelist',
        Headers: ['Origin', 'Content-Type', 'Accept', 'Mcp-Protocol-Version', 'Mcp-Method', 'Mcp-Name', 'traceparent'],
      },
      CookiesConfig: { CookieBehavior: 'none' },
      QueryStringsConfig: { QueryStringBehavior: 'none' },
    });
    const mcp = behaviorOf(withApi, MCP_PATH_PATTERN);
    const other = behaviorOf(withApi, '/api/v1/*');
    expect(mcp.OriginRequestPolicyId).not.toEqual(other.OriginRequestPolicyId);
    // Authorization (cache key), the origin secret (origin), the methods and https stay as on the other API paths.
    expect(mcp.CachePolicyId).toEqual(other.CachePolicyId);
    expect(mcp.TargetOriginId).toBe(other.TargetOriginId);
    expect(mcp.AllowedMethods).toEqual(other.AllowedMethods);
    expect(mcp.ViewerProtocolPolicy).toBe(other.ViewerProtocolPolicy);
  });

  it('forwards exactly the viewer headers the API reads, and never X-Forwarded-For', () => {
    const reader = readFileSync(join(__dirname, '..', '..', 'apps', 'api', 'src', 'auth', 'adapters', 'inbound', 'http', 'client-location-headers.ts'), 'utf8');
    const read = [...reader.matchAll(/'(cloudfront-viewer-[a-z-]+)'/g)].map((match) => match[1]).sort();
    expect(API_VIEWER_HEADERS.map((name) => name.toLowerCase()).sort()).toStrictEqual(read);
    expect(JSON.stringify(withApi.findResources('AWS::CloudFront::OriginRequestPolicy'))).not.toMatch(/forwarded|real-ip/i);
  });

  it('enables no CloudFront access log that records query strings, cookies or client addresses (FR-056)', () => {
    withApi.resourceCountIs('AWS::CloudFront::Distribution', 1);
    expect(unsafeAccessLogs(withApi)).toStrictEqual([]);
  });

  it('refuses an API origin that is not a function URL host', () => {
    expect(() => synth({ api: { originDomain: 'https://abc.lambda-url.us-east-2.on.aws', originSecretVersion: 1 } })).toThrow(/apiOriginDomain/);
  });
});

describe('PortfolioStack /admin* behavior and cookie forwarding (T063, T064)', () => {
  it('sends /admin* to the Next.js origin, GET and HEAD only, never cached (FR-012, SR-04)', () => {
    for (const stack of [template, withApi]) {
      const admin = behaviorOf(stack, ADMIN_PATH_PATTERN);
      expect(admin.TargetOriginId).toBe(behaviorOf(stack, DEFAULT_PATH_PATTERN).TargetOriginId);
      expect(admin.CachePolicyId).toBe(cloudfront.CachePolicy.CACHING_DISABLED.cachePolicyId);
      expect(admin.AllowedMethods).toEqual(['GET', 'HEAD']);
      expect(admin.ViewerProtocolPolicy).toBe('redirect-to-https');
    }
  });

  it('forwards to /admin* only the Next router headers and _rsc: no cookies, no Host', () => {
    expect(originRequestPolicyOf(template, ADMIN_PATH_PATTERN)).toMatchObject({
      HeadersConfig: {
        HeaderBehavior: 'whitelist',
        Headers: ['rsc', 'next-router-prefetch', 'next-router-state-tree', 'next-router-segment-prefetch', 'next-url'],
      },
      CookiesConfig: { CookieBehavior: 'none' },
      QueryStringsConfig: { QueryStringBehavior: 'whitelist', QueryStrings: ['_rsc'] },
    });
  });

  it("forwards no cookies on any behavior but the API origin's (FR-012)", () => {
    for (const stack of [template, withApi]) {
      const siteBehaviors = behaviorsOf(stack).filter((behavior) => !(API_PATH_PATTERNS as readonly string[]).includes(behavior.PathPattern));
      expect(siteBehaviors.map((behavior) => behavior.PathPattern)).toEqual(expect.arrayContaining([DEFAULT_PATH_PATTERN, ADMIN_PATH_PATTERN, '/api/*']));
      for (const { PathPattern: pattern } of siteBehaviors) {
        expect(cacheKeyCookiesOf(stack, pattern), pattern).toBe('none');
        expect(originRequestPolicyOf(stack, pattern)?.CookiesConfig.CookieBehavior ?? 'none', pattern).toBe('none');
      }
    }
  });

  it('uses one response headers policy, or none, on every behavior (FR-006)', () => {
    // Headers come from next.config.ts until T060; then a behavior without the policy would skip the CSP.
    for (const stack of [template, withApi]) {
      const policyIds = new Set(behaviorsOf(stack).map((behavior) => JSON.stringify(behavior.ResponseHeadersPolicyId ?? null)));
      expect(policyIds.size).toBe(1);
    }
  });
});
