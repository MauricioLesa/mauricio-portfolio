import { aws_iam as iam } from 'aws-cdk-lib';
import { Construct } from 'constructs';

/**
 * The permissions boundary of every role the site's deploy chain creates (research R4). The site
 * bootstrap (infra/bootstrap/site.json) creates it and refuses a role or user without it, so nothing
 * the site deploys can act on the API's resources.
 */
export const SITE_PERMISSIONS_BOUNDARY = 'boundary-for-portfolio-site';

/** Puts the site boundary on every role in `scope`, CDK's own custom-resource roles included. */
export function applySiteBoundary(scope: Construct): void {
  iam.PermissionsBoundary.of(scope).apply(iam.ManagedPolicy.fromManagedPolicyName(scope, 'SiteBoundary', SITE_PERMISSIONS_BOUNDARY));
}
