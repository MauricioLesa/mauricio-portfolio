import { Aws, CfnOutput, Duration, Stack, StackProps, Token, aws_iam as iam } from 'aws-cdk-lib';
import { Construct } from 'constructs';

// T123: the role the Deploy workflow (.github/workflows/deploy.yml) assumes through GitHub OIDC.
// The owner deploys this stack once, by hand; it is a separate CDK app (bin/github-deploy.ts) so
// the portfolio stack never changes its own deploy permissions.
//
// The role can do one thing: assume the CDK bootstrap roles, which `cdk deploy` uses for
// everything else. What a deploy may change is therefore bounded by the bootstrap's execution
// policy, exactly as for the owner's manual deploys.

const GITHUB_OIDC_HOST = 'token.actions.githubusercontent.com';
const STS_AUDIENCE = 'sts.amazonaws.com';
/**
 * Jobs of this repository that run in the `production` environment get a token with this subject. The
 * subject names no branch, so the environment's deployment-branch rule (main only, docs/deploy.md) is
 * what keeps other branches out.
 */
const TRUSTED_SUBJECT = 'repo:MauricioLesa/mauricio-portfolio:environment:production';
/** The default `cdk bootstrap` qualifier; the portfolio uses the default bootstrap. */
const BOOTSTRAP_QUALIFIER = 'hnb659fds';
const BOOTSTRAP_ROLE_KINDS = ['deploy-role', 'file-publishing-role', 'image-publishing-role', 'lookup-role'];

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
        resources: BOOTSTRAP_ROLE_KINDS.map(
          (kind) =>
            `arn:${Aws.PARTITION}:iam::${Aws.ACCOUNT_ID}:role/cdk-${BOOTSTRAP_QUALIFIER}-${kind}-${Aws.ACCOUNT_ID}-${this.region}`,
        ),
      }),
    );

    new CfnOutput(this, 'DeployRoleArn', {
      value: role.roleArn,
      description: 'Save as the AWS_DEPLOY_ROLE_ARN secret of the GitHub production environment',
    });
  }
}
