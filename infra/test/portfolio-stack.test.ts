import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalHostFunctionCode } from '../lib/canonical-host-function';
import { CERTIFICATE_REGION, CertificateStack } from '../lib/certificate-stack';
import { PortfolioStack, type PortfolioStackProps } from '../lib/portfolio-stack';

type Resource = { Type: string; Properties?: Record<string, unknown> };
type Statement = { Action?: unknown; Resource?: unknown; NotAction?: unknown };

let workDir: string;
let template: Template;
let buildDirs: { lambdaCodePath: string; nextStaticDir: string; publicDir: string; privateDir: string };

beforeAll(() => {
  // Stand-ins for the build output, so the tests don't need `next build` or `package:lambda`.
  workDir = mkdtempSync(join(tmpdir(), 'portfolio-stack-'));
  const lambdaDir = join(workDir, 'lambda');
  const nextStatic = join(workDir, 'static');
  const publicDir = join(workDir, 'public');
  // A stand-in for the gitignored private/ folder: the CV, plus a file that must not be uploaded.
  const privateDir = join(workDir, 'private');
  for (const dir of [lambdaDir, nextStatic, publicDir, privateDir]) mkdirSync(dir);
  writeFileSync(join(lambdaDir, 'run.sh'), '#!/bin/bash\nexec node server.js\n');
  writeFileSync(join(nextStatic, 'app.js'), '');
  writeFileSync(join(publicDir, 'favicon.svg'), '');
  writeFileSync(join(privateDir, 'cv.pdf'), '%PDF-1.4 test');
  writeFileSync(join(privateDir, 'notes.txt'), 'not for upload');

  buildDirs = { lambdaCodePath: lambdaDir, nextStaticDir: nextStatic, publicDir, privateDir };
  template = synth();
  // A CDK synth takes about 5 s alone and can pass vitest's 10 s hook default when the whole suite
  // runs in parallel on a cold Windows or CI machine; a timeout here skips every test in this file.
}, 60_000);

function synth(extra: Partial<PortfolioStackProps> = {}, app = new App()): Template {
  const stack = new PortfolioStack(app, 'TestStack', {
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

function serverFunction(): Resource {
  const fn = resourcesOf('AWS::Lambda::Function').find((f) => f.Properties?.Handler === 'run.sh');
  if (!fn) throw new Error('server function not found');
  return fn;
}

describe('PortfolioStack', () => {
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

  it('reserves nothing when reservedConcurrency is 0 (account quota of 10)', () => {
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
            // Managed CachingDisabled policy.
            CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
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
    expect(policies).toHaveLength(2);
    for (const p of policies) {
      const headers = (
        p.Properties!.OriginRequestPolicyConfig as { HeadersConfig: { Headers: string[] } }
      ).HeadersConfig.Headers;
      expect(headers).toContain('CloudFront-Viewer-Address');
      expect(headers.map((h) => h.toLowerCase())).not.toContain('host');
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

  // Guards the no-domain path: the optional custom domain (T033) must add nothing to this template.
  // Asset hashes are masked because they follow the stand-in build files above, not the stack.
  it('synthesizes the recorded template when no custom domain is set', async () => {
    const masked = JSON.stringify(template.toJSON(), null, 2).replace(/[0-9a-f]{64}/g, '<asset-hash>');
    await expect(masked).toMatchFileSnapshot('./__snapshots__/portfolio-stack.template.json');
  });

  it('has no Secrets Manager secret, VPC or NAT gateway', () => {
    template.resourceCountIs('AWS::SecretsManager::Secret', 0);
    template.resourceCountIs('AWS::EC2::VPC', 0);
    template.resourceCountIs('AWS::EC2::NatGateway', 0);
  });
});

// T056: the private CV bucket, the PDF upload and the function's access to it.
describe('PortfolioStack CV download', () => {
  const cvBucketId = () => {
    const ids = Object.keys(template.findResources('AWS::S3::Bucket')).filter((id) => id.startsWith('CvBucket'));
    expect(ids).toHaveLength(1);
    return ids[0]!;
  };

  /**
   * The statements of the policies attached to one role. policyStatements() covers every role,
   * including the BucketDeployment handlers, which legitimately write to S3, so per-role checks
   * (what the server function may do, what each upload handler may touch) need this narrower view.
   */
  function roleStatements(roleId: string): Statement[] {
    return resourcesOf('AWS::IAM::Policy')
      .filter((p) => asArray(p.Properties?.Roles).some((r) => (r as { Ref?: string }).Ref === roleId))
      .flatMap((p) => (p.Properties!.PolicyDocument as { Statement: Statement[] }).Statement);
  }

  const roleOf = (fn: Resource) => (fn.Properties!.Role as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0];

  /** The role of the handler Lambda behind each BucketDeployment, keyed by its destination bucket. */
  function deploymentHandlerRoles(): { bucketId: string; roleId: string }[] {
    const functions = template.findResources('AWS::Lambda::Function');
    return resourcesOf('Custom::CDKBucketDeployment').map((d) => {
      const fnId = (d.Properties!.ServiceToken as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0];
      const bucketId = (d.Properties!.DestinationBucketName as { Ref: string }).Ref;
      return { bucketId, roleId: roleOf(functions[fnId] as Resource) };
    });
  }

  /** The asset folders CDK staged for one synth of `app`, as written to its cloud assembly. */
  function stagedAssetDirs(app: App): string[] {
    synth({}, app);
    const outdir = app.synth().directory;
    return readdirSync(outdir)
      .filter((name) => name.startsWith('asset.'))
      .map((name) => join(outdir, name));
  }

  it('is private: Block Public Access, SSE-S3, SSL only, owner-enforced, no website hosting, retained', () => {
    const bucket = template.findResources('AWS::S3::Bucket')[cvBucketId()] as Resource & { DeletionPolicy?: string };
    expect(bucket.Properties).toMatchObject({
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }],
      },
      OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
    });
    expect(bucket.Properties).not.toHaveProperty('WebsiteConfiguration');
    expect(bucket.DeletionPolicy).toBe('Retain');

    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      Bucket: { Ref: cvBucketId() },
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({ Effect: 'Deny', Condition: { Bool: { 'aws:SecureTransport': 'false' } } }),
        ]),
      },
    });
  });

  it('is not a CloudFront origin', () => {
    const [distribution] = resourcesOf('AWS::CloudFront::Distribution');
    expect(JSON.stringify(distribution)).not.toContain(cvBucketId());
  });

  it('gives the function the bucket, the object key and the visitor-hash parameter name', () => {
    expect((serverFunction().Properties!.Environment as { Variables: Record<string, unknown> }).Variables).toMatchObject({
      AWS_MODE: 'real',
      CV_BUCKET_NAME: { Ref: cvBucketId() },
      CV_OBJECT_KEY: 'cv/cv.pdf',
      VISITOR_HASH_SECRET_PARAM: '/portfolio/visitor-hash-secret',
    });
  });

  it('lets the function s3:GetObject the one CV object, and no other S3 action or object', () => {
    const s3Statements = roleStatements(roleOf(serverFunction())).filter((s) =>
      asArray(s.Action).some((a) => typeof a === 'string' && a.startsWith('s3:')),
    );
    expect(s3Statements).toHaveLength(1);
    expect(asArray(s3Statements[0]!.Action)).toEqual(['s3:GetObject']);
    const resources = asArray(s3Statements[0]!.Resource);
    expect(resources).toHaveLength(1);
    expect(resources[0]).toEqual({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [cvBucketId(), 'Arn'] }, '/cv/cv.pdf']] });
  });

  it('uploads private/cv.pdf, and only that file, to cv/ as a PDF, pruning old files there', () => {
    template.hasResourceProperties('Custom::CDKBucketDeployment', {
      DestinationBucketName: { Ref: cvBucketId() },
      DestinationBucketKeyPrefix: 'cv/',
      SystemMetadata: { 'content-type': 'application/pdf' },
      Prune: true,
    });

    const withCv = stagedAssetDirs(new App()).filter((dir) => existsSync(join(dir, 'cv.pdf')));
    expect(withCv).toHaveLength(1);
    expect(readdirSync(withCv[0]!)).toEqual(['cv.pdf']);
    // A second full synth, so the same allowance as the beforeAll hook above.
  }, 60_000);

  it('uploads the CV with its own handler, and the static-asset handler has no access to the CV bucket', () => {
    const handlers = deploymentHandlerRoles();
    const cvRoles = new Set(handlers.filter((h) => h.bucketId === cvBucketId()).map((h) => h.roleId));
    const otherRoles = new Set(handlers.filter((h) => h.bucketId !== cvBucketId()).map((h) => h.roleId));
    expect(cvRoles.size).toBe(1);
    expect(otherRoles.size).toBeGreaterThan(0);
    const [cvRole] = [...cvRoles];
    expect(otherRoles.has(cvRole!)).toBe(false);

    for (const roleId of otherRoles) expect(JSON.stringify(roleStatements(roleId))).not.toContain(cvBucketId());
    const staticBucketId = [...new Set(handlers.map((h) => h.bucketId))].find((id) => id !== cvBucketId())!;
    expect(JSON.stringify(roleStatements(cvRole!))).not.toContain(staticBucketId);
  });

  it('fails synth with a clear message when private/cv.pdf is missing', () => {
    const emptyDir = join(workDir, 'no-cv');
    mkdirSync(emptyDir);
    expect(() => synth({ privateDir: emptyDir })).toThrow(/cv\.pdf is missing\. Put the CV PDF there/);
  });
});

// T033: the optional custom domain. A dummy account, because cross-region references need one.
describe('PortfolioStack with a custom domain', () => {
  const customDomain = { domainName: 'example.com', hostedZoneId: 'Z0123456789ABCDEFGHIJ' };
  const { domainName, hostedZoneId } = customDomain;
  let site: Template;
  let certificate: Template;
  let certificateRegion: string;

  beforeAll(() => {
    const app = new App();
    const account = '123456789012';
    const certificateStack = new CertificateStack(app, 'TestCertificateStack', {
      env: { account, region: CERTIFICATE_REGION },
      crossRegionReferences: true,
      customDomain,
    });
    site = synth(
      {
        env: { account, region: 'us-east-2' },
        crossRegionReferences: true,
        customDomain: { ...customDomain, certificate: certificateStack.certificate },
      },
      app,
    );
    certificate = Template.fromStack(certificateStack);
    certificateRegion = certificateStack.region;
  }, 60_000);

  it('requests one DNS-validated certificate for the apex and www, in the hosted zone, in us-east-1', () => {
    expect(certificateRegion).toBe('us-east-1');
    certificate.resourceCountIs('AWS::CertificateManager::Certificate', 1);
    certificate.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: domainName,
      SubjectAlternativeNames: [`www.${domainName}`],
      ValidationMethod: 'DNS',
      DomainValidationOptions: [
        { DomainName: domainName, HostedZoneId: hostedZoneId },
        { DomainName: `www.${domainName}`, HostedZoneId: hostedZoneId },
      ],
    });
  });

  it('serves the apex and www from the distribution with that certificate (SNI, TLS 1.2+)', () => {
    site.resourceCountIs('AWS::CloudFront::Distribution', 1);
    site.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        Aliases: [domainName, `www.${domainName}`],
        ViewerCertificate: {
          // The certificate ARN arrives through the cross-region reference (an SSM parameter).
          AcmCertificateArn: Match.anyValue(),
          SslSupportMethod: 'sni-only',
          MinimumProtocolVersion: 'TLSv1.2_2021',
        },
      }),
    });
  });

  it('creates A and AAAA alias records to the distribution for the apex and www', () => {
    const records = Object.values(site.findResources('AWS::Route53::RecordSet')) as Resource[];
    const summary = records.map((r) => ({
      name: r.Properties!.Name,
      type: r.Properties!.Type,
      zone: r.Properties!.HostedZoneId,
      target: (r.Properties!.AliasTarget as { DNSName: unknown }).DNSName,
    }));
    const distributionId = Object.keys(site.findResources('AWS::CloudFront::Distribution'))[0]!;
    const target = { 'Fn::GetAtt': [distributionId, 'DomainName'] };
    expect(summary).toEqual(
      expect.arrayContaining([
        { name: `${domainName}.`, type: 'A', zone: hostedZoneId, target },
        { name: `${domainName}.`, type: 'AAAA', zone: hostedZoneId, target },
        { name: `www.${domainName}.`, type: 'A', zone: hostedZoneId, target },
        { name: `www.${domainName}.`, type: 'AAAA', zone: hostedZoneId, target },
      ]),
    );
    expect(summary).toHaveLength(4);
  });

  it('runs the canonical-host redirect on viewer request for every behavior', () => {
    site.resourceCountIs('AWS::CloudFront::Function', 1);
    site.hasResourceProperties('AWS::CloudFront::Function', {
      FunctionCode: canonicalHostFunctionCode(domainName),
      FunctionConfig: Match.objectLike({ Runtime: 'cloudfront-js-2.0' }),
      AutoPublish: true,
    });
    const functionId = Object.keys(site.findResources('AWS::CloudFront::Function'))[0]!;
    const config = (Object.values(site.findResources('AWS::CloudFront::Distribution'))[0] as Resource).Properties!
      .DistributionConfig as {
      DefaultCacheBehavior: { FunctionAssociations?: unknown };
      CacheBehaviors: { PathPattern: string; FunctionAssociations?: unknown }[];
    };
    const association = [{ EventType: 'viewer-request', FunctionARN: { 'Fn::GetAtt': [functionId, 'FunctionARN'] } }];
    expect(config.DefaultCacheBehavior.FunctionAssociations).toEqual(association);
    expect(config.CacheBehaviors.map((b) => b.PathPattern).sort()).toEqual(['/_next/static/*', '/api/*']);
    for (const behavior of config.CacheBehaviors) expect(behavior.FunctionAssociations).toEqual(association);
  });

  it('outputs the custom domain as the site URL', () => {
    site.hasOutput('SiteUrl', { Value: `https://${domainName}` });
  });

  it('has no IAM statement with Action "*" or Resource "*" in either stack', () => {
    for (const t of [site, certificate]) {
      const json = JSON.stringify(t.toJSON());
      // A wildcard as a string or as an array entry.
      expect(json).not.toMatch(/"(Action|Resource)":\s*"\*"/);
      expect(json).not.toMatch(/"(Action|Resource)":\s*\[[^\]]*"\*"/);
    }
  });
});

describe('PortfolioStack without a custom domain', () => {
  it('has no certificate, alias, record or CloudFront Function', () => {
    template.resourceCountIs('AWS::CloudFront::Function', 0);
    template.resourceCountIs('AWS::Route53::RecordSet', 0);
    template.resourceCountIs('AWS::CertificateManager::Certificate', 0);
    const config = (resourcesOf('AWS::CloudFront::Distribution')[0]!.Properties!.DistributionConfig ?? {}) as Record<
      string,
      unknown
    >;
    expect(config.Aliases).toBeUndefined();
    expect(config.ViewerCertificate).toBeUndefined();
  });
});
