import { Aws, CfnOutput, CliCredentialsStackSynthesizer, Duration, Stack, StackProps, Token, aws_iam as iam } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { applySiteBoundary } from './site-boundary';

// T123: the role the Deploy workflow (.github/workflows/deploy.yml) assumes through GitHub OIDC.
// The owner deploys this stack once, by hand; it is a separate CDK app (bin/github-deploy.ts) so
// the portfolio stack never changes its own deploy permissions. Deployed with the owner's own
// credentials (CliCredentialsStackSynthesizer): the site deploy role is denied this stack (research R4).
//
// The role can do one thing: assume the CDK bootstrap roles, which `cdk deploy` uses for
// everything else. What a deploy may change is therefore bounded by the bootstrap's execution
// policy, exactly as for the owner's manual deploys.

export const GITHUB_OIDC_HOST = 'token.actions.githubusercontent.com';
export const STS_AUDIENCE = 'sts.amazonaws.com';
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
export const GITHUB_SUBJECT_PREFIX = 'repo:MauricioLesa@176785820/mauricio-portfolio@1451953721';

/** The default `cdk bootstrap` qualifier; the portfolio uses the default bootstrap. */
const BOOTSTRAP_QUALIFIER = 'hnb659fds';
export const BOOTSTRAP_ROLE_KINDS = ['deploy-role', 'file-publishing-role', 'image-publishing-role', 'lookup-role'];

/**
 * The OIDC subject of this repository's jobs in `environment`. GitHub writes the name verbatim (only
 * `:` is escaped, as %3A). It names no branch, so each environment's deployment-branch rule keeps
 * other branches out.
 */
export const trustedSubject = (environment: string) => `${GITHUB_SUBJECT_PREFIX}:environment:${environment.replaceAll(':', '%3A')}`;

/** The roles of one CDK bootstrap that `kinds` names, in this account and `region`. */
export const bootstrapRoleArns = (qualifier: string, region: string, kinds: readonly string[] = BOOTSTRAP_ROLE_KINDS) =>
  kinds.map((kind) => `arn:${Aws.PARTITION}:iam::${Aws.ACCOUNT_ID}:role/cdk-${qualifier}-${kind}-${Aws.ACCOUNT_ID}-${region}`);

export interface GithubDeployStackProps extends StackProps {
  /**
   * An IAM account holds one OIDC provider per URL. If the account already has GitHub's, pass its
   * ARN (`-c existingOidcProviderArn=…`) and the stack uses it instead of creating another.
   */
  readonly existingOidcProviderArn?: string;
}

export class GithubDeployStack extends Stack {
  constructor(scope: Construct, id: string, props: GithubDeployStackProps) {
    super(scope, id, { ...props, synthesizer: new CliCredentialsStackSynthesizer() });
    // CloudFormation still updates this stack with the site's execution role, which refuses roles without it.
    applySiteBoundary(this);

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
          [`${GITHUB_OIDC_HOST}:sub`]: trustedSubject(DEPLOY_ENVIRONMENT),
        },
      }),
      maxSessionDuration: Duration.hours(1),
    });

    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['sts:AssumeRole'],
        resources: bootstrapRoleArns(BOOTSTRAP_QUALIFIER, this.region),
      }),
    );

    new CfnOutput(this, 'DeployRoleArn', {
      value: role.roleArn,
      description: `Save as the AWS_DEPLOY_ROLE_ARN secret of the GitHub "${DEPLOY_ENVIRONMENT}" environment`,
    });
  }
}
