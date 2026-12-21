import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App, type Stack } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { afterAll, describe, expect, it } from 'vitest';
import { ApiStack } from '../lib/api-stack';
import { AuthStack } from '../lib/auth-stack';

// SR-08: the AWS Solutions rule pack on the API and Cognito stacks. A finding fails the test until it
// is fixed or acknowledged on its construct with a one-line reason (Validations.of(...).acknowledge).

const codeDir = mkdtempSync(join(tmpdir(), 'cdk-nag-'));
writeFileSync(join(codeDir, 'run.sh'), '');
afterAll(() => rmSync(codeDir, { recursive: true, force: true }));

/** The rule names and resources of every finding not acknowledged in the stack. */
function findings(stack: Stack): string[] {
  return new AwsSolutionsChecks()
    .validateScope(stack)
    .violations.flatMap((violation) => violation.violatingResources.map((resource) => `${violation.ruleName} ${resource.locations.join('/')}`));
}

describe('cdk-nag AwsSolutions', () => {
  it.each([5, 0])('finds nothing unacknowledged in ApiStack (reserved concurrency %s)', (reservedConcurrency) => {
    const stack = new ApiStack(new App(), 'ApiStack', {
      env: { region: 'us-east-2' },
      siteOrigin: 'https://site.example',
      originSecretVersions: { current: 1 },
      reservedConcurrency,
      lambdaCodePath: codeDir,
    });
    expect(findings(stack)).toEqual([]);
  }, 60_000);

  it('finds nothing unacknowledged in PortfolioAuthStack', () => {
    const stack = new AuthStack(new App(), 'PortfolioAuthStack', {
      env: { region: 'us-east-2' },
      siteOrigin: 'https://site.example',
      domainPrefix: 'example-admin',
    });
    expect(findings(stack)).toEqual([]);
  }, 60_000);
});
