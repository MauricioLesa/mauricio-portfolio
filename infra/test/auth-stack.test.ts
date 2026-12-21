import { App, CliCredentialsStackSynthesizer } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuthStack, type AuthStackProps } from '../lib/auth-stack';

// The pool and its clients are the admin sign-in's security boundary (research R6), so the settings
// an attacker would look for are asserted exactly.

type Resource = { Type: string; Properties: Record<string, unknown>; DeletionPolicy?: string; UpdateReplacePolicy?: string };

function authStack(overrides: Partial<AuthStackProps> = {}): AuthStack {
  return new AuthStack(new App(), 'TestAuthStack', {
    env: { region: 'us-east-2' },
    siteOrigin: 'https://example.com/',
    domainPrefix: 'example-admin',
    ...overrides,
  });
}

const synth = (overrides: Partial<AuthStackProps> = {}) => Template.fromStack(authStack(overrides));

const resourcesOf = (template: Template, type: string) => Object.values(template.findResources(type)) as Resource[];

describe('AuthStack', () => {
  let template: Template;
  let pool: Resource;
  let clients: Resource[];
  beforeAll(() => {
    template = synth();
    [pool] = resourcesOf(template, 'AWS::Cognito::UserPool') as [Resource];
    clients = resourcesOf(template, 'AWS::Cognito::UserPoolClient');
    // A synth can pass the 10 s hook default when the whole suite runs in parallel.
  }, 60_000);

  it('lets only an administrator create users', () => {
    expect(pool.Properties.AdminCreateUserConfig).toEqual({ AllowAdminCreateUserOnly: true });
  });

  it('requires MFA with an authenticator app only', () => {
    expect(pool.Properties.MfaConfiguration).toBe('ON');
    expect(pool.Properties.EnabledMfas).toEqual(['SOFTWARE_TOKEN_MFA']);
  });

  it('is on the Essentials plan, recovers by email only and sends with Cognito', () => {
    expect(pool.Properties.UserPoolTier).toBe('ESSENTIALS');
    expect(pool.Properties.AccountRecoverySetting).toEqual({ RecoveryMechanisms: [{ Name: 'verified_email', Priority: 1 }] });
    expect(pool.Properties.EmailConfiguration).toEqual({ EmailSendingAccount: 'COGNITO_DEFAULT' });
  });

  it('deploys only with the caller’s own credentials, never through bootstrap roles', () => {
    expect(authStack().synthesizer).toBeInstanceOf(CliCredentialsStackSynthesizer);
  });

  it('carries the tag the site guardrail denies Cognito actions on', () => {
    template.hasResourceProperties('AWS::Cognito::UserPool', { UserPoolTags: { project: 'portfolio-api' } });
  });

  it('survives a stack deletion or replacement', () => {
    expect(pool.Properties.DeletionProtection).toBe('ACTIVE');
    expect(pool.DeletionPolicy).toBe('Retain');
    expect(pool.UpdateReplacePolicy).toBe('Retain');
  });

  it('has the admin group', () => {
    template.hasResourceProperties('AWS::Cognito::UserPoolGroup', { GroupName: 'admin' });
  });

  it('serves managed login version 2 with a style for each client', () => {
    template.hasResourceProperties('AWS::Cognito::UserPoolDomain', { Domain: 'example-admin', ManagedLoginVersion: 2 });
    const clientIds = Object.keys(template.findResources('AWS::Cognito::UserPoolClient')).map((id) => ({ Ref: id }));
    const styledIds = resourcesOf(template, 'AWS::Cognito::ManagedLoginBranding').map((style) => style.Properties.ClientId);
    expect(styledIds).toEqual(expect.arrayContaining(clientIds));
    expect(styledIds).toHaveLength(clientIds.length);
  });

  it('has two public clients limited to the PKCE code flow', () => {
    expect(clients).toHaveLength(2);
    for (const { Properties: client } of clients) {
      expect(client.GenerateSecret).toBe(false);
      expect(client.AllowedOAuthFlows).toEqual(['code']);
      expect(client.AllowedOAuthScopes).toEqual(['openid', 'email']);
      expect(client.ExplicitAuthFlows).toEqual(['ALLOW_REFRESH_TOKEN_AUTH']);
      expect(client.SupportedIdentityProviders).toEqual(['COGNITO']);
      expect(client.PreventUserExistenceErrors).toBe('ENABLED');
      expect(client.EnableTokenRevocation).toBe(true);
    }
  });

  it('issues 5-minute tokens and the shortest refresh token', () => {
    for (const { Properties: client } of clients) {
      expect(client).toMatchObject({ AccessTokenValidity: 5, IdTokenValidity: 5, RefreshTokenValidity: 60 });
      expect(client.TokenValidityUnits).toEqual({ AccessToken: 'minutes', IdToken: 'minutes', RefreshToken: 'minutes' });
    }
  });

  it('gives each client only its own exact callback and sign-out URLs', () => {
    const urls = clients.map(({ Properties: client }) => [client.CallbackURLs, client.LogoutURLs]);
    expect(urls).toEqual(
      expect.arrayContaining([
        [['https://example.com/api/auth/callback'], ['https://example.com/admin/signed-out']],
        [['http://localhost:3000/api/auth/callback'], ['http://localhost:3000/admin/signed-out']],
      ]),
    );
  });

  it('outputs every Cognito setting the API reads', () => {
    for (const name of ['UserPoolId', 'CognitoDomain', 'CognitoIssuer', 'CognitoClientId', 'CognitoRedirectUri', 'CognitoLocalClientId']) {
      template.hasOutput(name, { Value: Match.anyValue() });
    }
    template.hasOutput('CognitoRedirectUri', { Value: 'https://example.com/api/auth/callback' });
  });

  it('accepts another loopback origin for the local client', () => {
    synth({ localOrigin: 'http://127.0.0.1:3001' }).hasResourceProperties('AWS::Cognito::UserPoolClient', {
      CallbackURLs: ['http://127.0.0.1:3001/api/auth/callback'],
    });
  });

  it.each(['http://example.com', 'https://localhost', 'ftp://example.com', 'not a url'])('refuses the site origin %s', (siteOrigin) => {
    expect(() => synth({ siteOrigin })).toThrow(/siteUrl/);
  });

  it('refuses a local origin that is not on this machine', () => {
    expect(() => synth({ localOrigin: 'https://attacker.example' })).toThrow('localOrigin must be a loopback origin');
  });
});
