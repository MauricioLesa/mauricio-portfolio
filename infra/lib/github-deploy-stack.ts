import { Aws, CfnOutput, Duration, Stack, StackProps, Token, aws_iam as iam } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { CERTIFICATE_REGION } from './certificate-stack';

// T123: the role the Deploy workflow (.github/workflows/deploy.yml) assumes through GitHub OIDC.
// The owner deploys this stack once, by hand; it is a separate CDK app (bin/github-deploy.ts) so
// the portfolio stack never changes its own deploy permissions.
//
// The role can do one thing: assume the CDK bootstrap roles (of its own region, and of us-east-1 for
// the optional custom domain's certificate stack, T033), which `cdk deploy` uses for
// everything else. What a deploy may change is therefore bounded by the bootstrap's execution
// policy, exactly as for the owner's manual deploys.

const GITHUB_OIDC_HOST = 'token.actions.githubusercontent.com';
const STS_AUDIENCE = 'sts.amazonaws.com';
/**
 * The GitHub environment the deploy job runs in, created by the owner in the repository settings.
 * .github/workflows/deploy.yml must name the same one (checked in infra/test/github-deploy-stack.test.ts).
 */
export const DEPLOY_ENVIRONMENT = 'AWS deploy';

/**
 * How GitHub names this repository in OIDC subjects. Repositories created after 2026-07-15 use the
 * immutable form `repo:<owner>@<owner id>/<repo>@<repo id>`, which survives renames; this one
 * (created 2026-11-09) does. Read from GET /repos/MauricioLesa/mauricio-portfolio/actions/oidc/customization/sub
 * (`sub_claim_prefix`). Both IDs are public.
 */
const GITHUB_SUBJECT_PREFIX = 'repo:MauricioLesa@176785820/mauricio-portfolio@1451953721';

/**
 * Jobs of this repository that run in the deploy environment get a token with this subject. GitHub
 * writes the environment name verbatim (only `:` is escaped, as %3A). The subject names no branch,
 * so the environment's deployment-branch rule (main only, docs/deploy.md) keeps other branches out.
 */
const TRUSTED_SUBJECT = `${GITHUB_SUBJECT_PREFIX}:environment:${DEPLOY_ENVIRONMENT.replaceAll(':', '%3A')}`;
/** The default `cdk bootstrap` qualifier; the portfolio uses the default bootstrap. */
const BOOTSTRAP_QUALIFIER = 'hnb659fds';
const BOOTSTRAP_ROLE_KINDS = ['deploy-role', 'file-publishing-role', 'image-publishing-role', 'lookup-role'];
const CERTIFICATE_BOOTSTRAP_ROLE_KINDS = ['deploy-role', 'file-publishing-role'];

const bootstrapRoleArn = (kind: string, region: string) =>
  `arn:${Aws.PARTITION}:iam::${Aws.ACCOUNT_ID}:role/cdk-${BOOTSTRAP_QUALIFIER}-${kind}-${Aws.ACCOUNT_ID}-${region}`;

export interface GithubDeployStackProps extends StackProps {
  /**
   * An IAM account holds one OIDC provider per URL. If the account already has GitHub's, pass its
   * ARN (`-c existingOidcProviderArn=…`) and the stack uses it instead of creating another.
   */
  readonly existingOidcProviderArn?: string;
}

export class GithubDeployStack extends Stack {
  constructor(scope: Construct, id: string, props: GithubDeployStackProps) {
    super(scope, id, props);

    if (Token.isUnresolved(this.region)) {
      throw new Error('GithubDeployStack needs an explicit region (env.region): the CDK bootstrap role names include it.');
    }

    const providerArn =
      props.existingOidcProviderArn ??
      new iam.OidcProviderNative(this, 'GithubOidcProvider', {
        url: `https://${GITHUB_OIDC_HOST}`,
        clientIds: [STS_AUDIENCE],
      }).oidcProviderArn;

    const role = new iam.Role(this, 'DeployRole', {
      description: 'GitHub Actions deploy of the portfolio: may only assume the CDK bootstrap roles',
      assumedBy: new iam.WebIdentityPrincipal(providerArn, {
        StringEquals: {
          [`${GITHUB_OIDC_HOST}:aud`]: STS_AUDIENCE,
          [`${GITHUB_OIDC_HOST}:sub`]: TRUSTED_SUBJECT,
        },
      }),
      maxSessionDuration: Duration.hours(1),
    });

    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['sts:AssumeRole'],
        resources: [
          ...BOOTSTRAP_ROLE_KINDS.map((kind) => bootstrapRoleArn(kind, this.region)),
          // The certificate stack has no lookups or Docker images, so deploy and file publishing are
          // enough there. These roles exist only once the owner bootstraps us-east-1 for the domain.
          ...CERTIFICATE_BOOTSTRAP_ROLE_KINDS.map((kind) => bootstrapRoleArn(kind, CERTIFICATE_REGION)),
        ],
      }),
    );

    new CfnOutput(this, 'DeployRoleArn', {
      value: role.roleArn,
      description: `Save as the AWS_DEPLOY_ROLE_ARN secret of the GitHub "${DEPLOY_ENVIRONMENT}" environment`,
    });
  }
}
