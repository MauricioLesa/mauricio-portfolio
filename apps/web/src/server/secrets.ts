import 'server-only';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { getConfig, requireConfig, type Config } from './config';

// T019: secrets that live in SSM Parameter Store. `readSecureParameter` reads one on every call;
// callers cache the value (createSecrets below, getModel.ts for the API key), so each is read once
// per process (one Lambda container). The values never go to logs or to the browser.
// Moves into getDeps() (src/server/deps.ts) when T018 (epic us3-assistant-full) lands.

/** The visitor-hash key in fake mode (dev, tests, CI). Not a secret: it only has to be stable. */
export const FAKE_VISITOR_HASH_SECRET = 'fake-visitor-hash-secret';

/** The one SSM call this module makes, so tests can pass a fake client. */
export type SsmClient = Pick<SSMClient, 'send'>;

/** Reads a SecureString, decrypted with its KMS key. Throws if it is missing or empty. */
export async function readSecureParameter(name: string, ssm: SsmClient = new SSMClient({})): Promise<string> {
  const out = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
  const value = out.Parameter?.Value;
  if (!value) throw new Error(`SSM parameter ${name} is empty`);
  return value;
}

export interface Secrets {
  getVisitorHashSecret(): Promise<string>;
}

export function createSecrets(config: Config, ssm?: SsmClient): Secrets {
  let visitorHashSecret: Promise<string> | undefined;
  // async, so a missing VISITOR_HASH_SECRET_PARAM (requireConfig throws) comes back as a rejected
  // promise like any SSM failure, instead of a synchronous throw from getVisitorHashSecret().
  const loadVisitorHashSecret = async () =>
    readSecureParameter(requireConfig(config, 'VISITOR_HASH_SECRET_PARAM'), ssm);
  return {
    getVisitorHashSecret() {
      if (config.AWS_MODE === 'fake') return Promise.resolve(FAKE_VISITOR_HASH_SECRET);
      visitorHashSecret ??= loadVisitorHashSecret().catch((error: unknown) => {
        // Forget the failure, so a throttled or timed-out call is retried on the next request
        // instead of breaking the container until it is recycled.
        visitorHashSecret = undefined;
        throw error;
      });
      return visitorHashSecret;
    },
  };
}

let secrets: Secrets | undefined;

/** The process-wide instance, built from getConfig() on first use. */
export function getSecrets(): Secrets {
  secrets ??= createSecrets(getConfig());
  return secrets;
}
