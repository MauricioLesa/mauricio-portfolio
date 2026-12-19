import { Aws, CfnOutput, CliCredentialsStackSynthesizer, Duration, Stack, StackProps, Token, aws_iam as iam } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { API_QUALIFIER } from './api-stack';
import { bootstrapRoleArns, GITHUB_OIDC_HOST, STS_AUDIENCE, trustedSubject } from './github-deploy-stack';

// T016: the role the Deploy API workflow (.github/workflows/deploy-api.yml) assumes through GitHub
// OIDC. It may only assume the `papi` bootstrap's deploy and file-publishing roles, so an API deploy is bounded by that
// bootstrap's execution policy (infra/bootstrap/api.json, research R4).
//
// A stack of its own, deployed by the owner with their own credentials (CliCredentialsStackSynthesizer):
// CloudFormation then has no service role for it, so neither deploy chain can change this role, and
// the site bootstrap's guardrail can deny every change to it (infra/bootstrap/site.json).

/** The GitHub environment of the Deploy API job; .github/workflows/deploy-api.yml must name the same one. */
export const API_DEPLOY_ENVIRONMENT = 'AWS deploy API';

/** The role's IAM path, which the site bootstrap's guardrail denies. */
export const API_DEPLOY_ROLE_PATH = '/github-deploy-api/';

export class GithubApiDeployStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, { ...props, synthesizer: new CliCredentialsStackSynthesizer() });

    if (Token.isUnresolved(this.region)) {
      throw new Error('GithubApiDeployStack needs an explicit region (env.region): the CDK bootstrap role names include it.');
    }

    // GithubDeployStack created the account's one GitHub provider; its ARN is fixed by the URL.
    const providerArn = `arn:${Aws.PARTITION}:iam::${Aws.ACCOUNT_ID}:oidc-provider/${GITHUB_OIDC_HOST}`;
    const role = new iam.Role(this, 'ApiDeployRole', {
      path: API_DEPLOY_ROLE_PATH,
      description: `GitHub Actions deploy of the portfolio API: may only assume the ${API_QUALIFIER} CDK deploy and file-publishing roles`,
      assumedBy: new iam.WebIdentityPrincipal(providerArn, {
        StringEquals: {
          [`${GITHUB_OIDC_HOST}:aud`]: STS_AUDIENCE,
          // The environment's deployment-branch rule (docs/deploy-api.md) keeps other branches out.
          [`${GITHUB_OIDC_HOST}:sub`]: trustedSubject(API_DEPLOY_ENVIRONMENT),
        },
      }),
      maxSessionDuration: Duration.hours(1),
    });
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['sts:AssumeRole'],
        // Deploy and asset upload only: ApiStack needs no lookups, and the lookup role can read the whole account.
        resources: bootstrapRoleArns(API_QUALIFIER, this.region, ['deploy-role', 'file-publishing-role']),
      }),
    );

    new CfnOutput(this, 'ApiDeployRoleArn', {
      value: role.roleArn,
      description: `Save as the AWS_API_DEPLOY_ROLE_ARN secret of the GitHub "${API_DEPLOY_ENVIRONMENT}" environment`,
    });
  }
}
