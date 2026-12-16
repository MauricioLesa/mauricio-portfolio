import { KMSClient } from '@aws-sdk/client-kms';
import type { AwsAuthSettings } from '../../../config/config.js';
import { createDsqlDatabase } from '../../../platform/db/dsql-connection.js';
import type { JsonLogger } from '../../../platform/logging/logger.js';
import type { AuthPorts } from '../../auth.module.js';
import { CognitoIdentityProvider } from './cognito/cognito-identity-provider.js';
import { JoseTokenVerifier } from './cognito/jose-token-verifier.js';
import { DrizzleSessionStore } from './db/drizzle-session-store.js';
import { KmsSecretBox } from './kms/kms-secret-box.js';

/** The real auth adapters: Cognito, jose, DSQL and KMS. Builds clients only; nothing connects until first use. */
export function awsAuthPorts(settings: AwsAuthSettings, logger: JsonLogger): AuthPorts {
  const database = createDsqlDatabase({ endpoint: settings.dsqlEndpoint, region: settings.region }, (code) =>
    logger.error('database_connection_error', { code }),
  );
  return {
    identityProvider: new CognitoIdentityProvider({
      domain: settings.cognitoDomain,
      clientId: settings.cognitoClientId,
      redirectUri: settings.cognitoRedirectUri,
    }),
    tokenVerifier: new JoseTokenVerifier({ issuer: settings.cognitoIssuer, clientId: settings.cognitoClientId }),
    sessionStore: new DrizzleSessionStore(database.db),
    secretBox: new KmsSecretBox(settings.kmsKeyId, new KMSClient({ region: settings.region })),
  };
}
