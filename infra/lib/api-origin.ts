import { CfnDynamicReference, CfnDynamicReferenceService } from 'aws-cdk-lib';

// Open question H, option (b): CloudFront adds a shared secret to every request to the API origin, and
// the API refuses requests without it (apps/api/src/platform/http/origin-secret.middleware.ts).

/** The header CloudFront adds; the API reads the same name. */
export const ORIGIN_SECRET_HEADER = 'x-origin-secret';

/**
 * An SSM String parameter the owner creates by hand (docs/deploy-api.md). A plain String, because a
 * CloudFormation dynamic reference to a SecureString can't be used in a Lambda environment or a
 * CloudFront origin header; both stacks read it by version.
 */
export const ORIGIN_SECRET_PARAM = '/portfolio/api-origin-secret';

/** Parses a parameter version from CDK context or the environment: a whole number from 1. */
export function parseSecretVersion(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9]\d{0,5}$/.test(value)) throw new Error(`${name} must be an SSM parameter version (a whole number from 1)`);
  return Number(value);
}

/**
 * An SSM String parameter's value at one version, as a CloudFormation dynamic reference that is resolved
 * at deploy time: the template holds only the reference. A pinned version makes a rotation a template change.
 */
export function pinnedParameterValue(name: string, version: number): string {
  // Not ssm.StringParameter.valueForStringParameter: it reuses the first version asked for in a stack.
  return new CfnDynamicReference(CfnDynamicReferenceService.SSM, `${name}:${version}`).toString();
}

/** The origin secret's value at one version. */
export function originSecretValue(version: number): string {
  return pinnedParameterValue(ORIGIN_SECRET_PARAM, version);
}
