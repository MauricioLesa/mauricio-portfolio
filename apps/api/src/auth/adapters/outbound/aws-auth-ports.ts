import type { AwsAuthSettings } from '../../../config/config.js';
import { createDsqlDatabase } from '../../../platform/db/dsql-connection.js';
import type { JsonLogger } from '../../../platform/logging/logger.js';
import type { AuthPorts } from '../../auth.module.js';
import { SIGNED_OUT_PATH } from '../../domain/return-to.js';
import { CognitoIdentityProvider } from './cognito/cognito-identity-provider.js';
import { JoseTokenVerifier } from './cognito/jose-token-verifier.js';
import { SystemClock } from '../../../shared/adapters/system-clock.js';
import { DrizzleConnectionStore } from './db/drizzle-connection-store.js';
import { DrizzleOAuthRecordHistory, oauthRecordAdapter } from './db/drizzle-oauth-record-store.js';
import { DrizzleSessionStore } from './db/drizzle-session-store.js';

/** The real auth adapters: Cognito, jose and DSQL. Builds clients only; nothing connects until first use. */
export function awsAuthPorts(settings: AwsAuthSettings, logger: JsonLogger): AuthPorts {
  const database = createDsqlDatabase({ endpoint: settings.dsqlEndpoint, region: settings.region }, (code) =>
    logger.error('database_connection_error', { code }),
  );
  return {
    identityProvider: new CognitoIdentityProvider({
      domain: settings.cognitoDomain,
      clientId: settings.cognitoClientId,
      redirectUri: settings.cognitoRedirectUri,
      // The callback and the signed-out page are both on the site's origin.
      logoutUri: `${new URL(settings.cognitoRedirectUri).origin}${SIGNED_OUT_PATH}`,
    }),
    tokenVerifier: new JoseTokenVerifier({ issuer: settings.cognitoIssuer, clientId: settings.cognitoClientId }),
    sessionStore: new DrizzleSessionStore(database.db),
    connectionStore: new DrizzleConnectionStore(database.db),
    oauthRecords: oauthRecordAdapter(database.db, new SystemClock()),
    oauthRecordHistory: new DrizzleOAuthRecordHistory(database.db),
  };
}
