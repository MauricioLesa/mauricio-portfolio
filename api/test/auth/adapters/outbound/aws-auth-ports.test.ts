import { describe, expect, it } from 'vitest';
import { awsAuthPorts } from '../../../../src/auth/adapters/outbound/aws-auth-ports.js';
import { CognitoIdentityProvider } from '../../../../src/auth/adapters/outbound/cognito/cognito-identity-provider.js';
import { JoseTokenVerifier } from '../../../../src/auth/adapters/outbound/cognito/jose-token-verifier.js';
import { DrizzleSessionStore } from '../../../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { KmsSecretBox } from '../../../../src/auth/adapters/outbound/kms/kms-secret-box.js';
import { JsonLogger } from '../../../../src/platform/logging/logger.js';

describe('awsAuthPorts', () => {
  it('binds each port to its AWS adapter without connecting to anything', () => {
    const ports = awsAuthPorts({
      cognitoDomain: 'https://login.example.auth.us-east-2.amazoncognito.com',
      cognitoIssuer: 'https://cognito-idp.us-east-2.amazonaws.com/us-east-2_abc',
      cognitoClientId: 'client123',
      cognitoRedirectUri: 'https://site.example/api/auth/callback',
      kmsKeyId: 'alias/portfolio-api',
      dsqlEndpoint: 'abc.dsql.us-east-2.on.aws',
      region: 'us-east-2',
    }, new JsonLogger('error', () => undefined));
    expect(ports.identityProvider).toBeInstanceOf(CognitoIdentityProvider);
    expect(ports.tokenVerifier).toBeInstanceOf(JoseTokenVerifier);
    expect(ports.sessionStore).toBeInstanceOf(DrizzleSessionStore);
    expect(ports.secretBox).toBeInstanceOf(KmsSecretBox);
  });
});
