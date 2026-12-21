import {
  CfnOutput,
  CliCredentialsStackSynthesizer,
  Duration,
  RemovalPolicy,
  Stack,
  StackProps,
  Tags,
  Validations,
  aws_cognito as cognito,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';

/** The API's sign-in callback and the page Cognito's logout returns to; same paths on every origin. */
export const CALLBACK_PATH = '/api/auth/callback';
export const SIGNED_OUT_PATH = '/admin/signed-out';

/** The Cognito group the API maps to its `admin` role; the API's copy is `ADMIN_GROUP` in apps/api/src/auth/domain/permissions.ts. */
export const ADMIN_GROUP = 'admin';

/** The local site that `next dev` serves (quickstart). */
export const DEFAULT_LOCAL_ORIGIN = 'http://localhost:3000';

export interface AuthStackProps extends StackProps {
  /** The deployed site's origin, e.g. `https://example.com`; the production client accepts only it. */
  readonly siteOrigin: string;
  /** The local site's origin for the local client. */
  readonly localOrigin?: string;
  /** Prefix of the managed login domain `<prefix>.auth.<region>.amazoncognito.com`; unique per region. */
  readonly domainPrefix: string;
}

/** Returns the bare origin of an http(s) URL, or throws naming the setting. */
export function originOf(url: string, settingName: string): string {
  if (!URL.canParse(url)) throw new Error(`${settingName} is not a URL`);
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error(`${settingName} must be http(s)`);
  return parsed.origin;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** True when the origin is on this machine. */
export function isLoopback(origin: string): boolean {
  return LOOPBACK_HOSTS.has(new URL(origin).hostname);
}

/**
 * The admin sign-in pool (research R6), in a stack of its own so that deploying the API can never
 * modify or replace it. It deploys only with the owner's own credentials, never through bootstrap
 * roles. No user is created here: the admin is added once with the AWS CLI (quickstart).
 */
export class AuthStack extends Stack {
  constructor(scope: Construct, id: string, props: AuthStackProps) {
    super(scope, id, { synthesizer: new CliCredentialsStackSynthesizer(), ...props });
    // The site's execution-role guardrail denies Cognito actions on pools with this tag (research R4).
    Tags.of(this).add('project', 'portfolio-api');

    const siteOrigin = originOf(props.siteOrigin, 'siteUrl');
    if (!siteOrigin.startsWith('https://') || isLoopback(siteOrigin)) throw new Error('siteUrl must be a public https origin');
    const localOrigin = originOf(props.localOrigin ?? DEFAULT_LOCAL_ORIGIN, 'localOrigin');
    if (!isLoopback(localOrigin)) throw new Error('localOrigin must be a loopback origin');

    const userPool = new cognito.UserPool(this, 'AdminUserPool', {
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: true } },
      mfa: cognito.Mfa.REQUIRED,
      mfaSecondFactor: { otp: true, sms: false, email: false },
      passwordPolicy: {
        minLength: 14,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
        passwordHistorySize: 5,
        tempPasswordValidity: Duration.days(3),
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      email: cognito.UserPoolEmail.withCognito(),
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    // cdk-nag (SR-08): the threat protection that comes with Plus is not used.
    Validations.of(userPool).acknowledge({
      id: 'AwsSolutions-COG8',
      reason: 'Essentials on purpose (research R6): Plus has no free tier, and one invited admin with TOTP required leaves its adaptive auth little to add',
    });

    new cognito.CfnUserPoolGroup(this, 'AdminGroup', {
      userPoolId: userPool.userPoolId,
      groupName: ADMIN_GROUP,
      description: 'Signs in to /admin with the admin role',
    });

    const domain = userPool.addDomain('ManagedLoginDomain', {
      cognitoDomain: { domainPrefix: props.domainPrefix },
      managedLoginVersion: cognito.ManagedLoginVersion.NEWER_MANAGED_LOGIN,
    });

    const productionClient = this.addAdminClient(userPool, 'ProductionClient', siteOrigin);
    const localClient = this.addAdminClient(userPool, 'LocalClient', localOrigin);

    const output = (id: string, value: string, description: string) => new CfnOutput(this, id, { value, description });
    output('UserPoolId', userPool.userPoolId, 'For the one-time admin user commands (quickstart)');
    output('CognitoDomain', domain.baseUrl(), 'API setting COGNITO_DOMAIN');
    output('CognitoIssuer', `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`, 'API setting COGNITO_ISSUER');
    output('CognitoClientId', productionClient.userPoolClientId, 'API setting COGNITO_CLIENT_ID (production)');
    output('CognitoRedirectUri', `${siteOrigin}${CALLBACK_PATH}`, 'API setting COGNITO_REDIRECT_URI (production)');
    output('CognitoLocalClientId', localClient.userPoolClientId, 'Local client; not usable until local sign-in is wired (tasks.md, open decisions)');
  }

  /** A public client for one origin: code grant with PKCE only, exact URLs, short-lived tokens. */
  private addAdminClient(userPool: cognito.UserPool, id: string, origin: string): cognito.UserPoolClient {
    const client = userPool.addClient(id, {
      generateSecret: false,
      // Only the managed login page signs in; with every flow off, CDK leaves just ALLOW_REFRESH_TOKEN_AUTH.
      authFlows: { userPassword: false, userSrp: false, custom: false, adminUserPassword: false, user: false },
      oAuth: {
        flows: { authorizationCodeGrant: true, implicitCodeGrant: false, clientCredentials: false },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL],
        callbackUrls: [`${origin}${CALLBACK_PATH}`],
        logoutUrls: [`${origin}${SIGNED_OUT_PATH}`],
      },
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: Duration.minutes(5),
      idTokenValidity: Duration.minutes(5),
      // Cognito's minimum; the API never reads the refresh token (research R7).
      refreshTokenValidity: Duration.minutes(60),
      // Room for a first sign-in: new password, then scanning the TOTP QR code.
      authSessionValidity: Duration.minutes(10),
    });
    // Managed login (version 2) shows a page only for clients that have a style; this uses Cognito's default look.
    new cognito.CfnManagedLoginBranding(this, `${id}Branding`, {
      userPoolId: userPool.userPoolId,
      clientId: client.userPoolClientId,
      useCognitoProvidedValues: true,
    });
    return client;
  }
}
