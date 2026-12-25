import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CLOCK, type Clock } from '../shared/application/ports/clock.js';
import { RANDOM_SOURCE, type RandomSource } from '../shared/application/ports/random-source.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { AuthenticateApp } from './application/authenticate-app.js';
import { AuthenticateRequest } from './application/authenticate-request.js';
import { CleanUpSessions } from './application/clean-up-sessions.js';
import { CompleteSignIn } from './application/complete-sign-in.js';
import { ConnectionApproval } from './application/connection-approval.js';
import { ManageConnections } from './application/manage-connections.js';
import { APP_TOKENS, type AppTokens } from './application/ports/app-tokens.js';
import { APPROVAL_REQUESTS, type ApprovalRequests } from './application/ports/approval-requests.js';
import { CONNECTION_STORE, type ConnectionStore } from './application/ports/connection-store.js';
import { IDENTITY_PROVIDER, type IdentityProvider } from './application/ports/identity-provider.js';
import { OAUTH_RECORD_HISTORY, type OAuthRecordHistory } from './application/ports/oauth-record-history.js';
import { SESSION_STORE, type SessionStore } from './application/ports/session-store.js';
import { TOKEN_VERIFIER, type TokenVerifier } from './application/ports/token-verifier.js';
import type { OAuthRecordAdapter } from './adapters/outbound/db/drizzle-oauth-record-store.js';
import { SignOut } from './application/sign-out.js';
import { StartSignIn } from './application/start-sign-in.js';
import { AuthController } from './adapters/inbound/http/auth.controller.js';
import { ConnectController } from './adapters/inbound/http/connect.controller.js';
import { ConnectionsController } from './adapters/inbound/http/connections.controller.js';
import { MCP_RESOURCE_PATH } from './adapters/inbound/http/oauth-server.js';
import { SessionGuard } from './adapters/inbound/http/session.guard.js';
import {
  NoAppTokens,
  NoApprovalRequests,
  NoOAuthRecordHistory,
  NotConfiguredConnectionStore,
  NotConfiguredIdentityProvider,
  NotConfiguredSessionStore,
  NotConfiguredTokenVerifier,
} from './adapters/outbound/not-configured.js';

/** The adapters behind the auth ports; tests pass fakes. */
export interface AuthPorts {
  identityProvider: IdentityProvider;
  tokenVerifier: TokenVerifier;
  sessionStore: SessionStore;
  connectionStore: ConnectionStore;
  /** The OAuth server's storage; without it the server is not mounted. */
  oauthRecords?: OAuthRecordAdapter;
  /** Cleanup of the OAuth server's storage; set together with oauthRecords. */
  oauthRecordHistory?: OAuthRecordHistory;
  /** The OAuth server's pending sign-ins; createApp sets it when it mounts the server. */
  approvalRequests?: ApprovalRequests;
  /** The OAuth server's tokens; createApp sets it when it mounts the server. */
  appTokens?: AppTokens;
}

/** Until the outbound adapters exist, every port fails closed (see not-configured.ts). */
export function notConfiguredAuthPorts(): AuthPorts {
  return {
    identityProvider: new NotConfiguredIdentityProvider(),
    tokenVerifier: new NotConfiguredTokenVerifier(),
    sessionStore: new NotConfiguredSessionStore(),
    connectionStore: new NotConfiguredConnectionStore(),
  };
}

/** Binds each auth port to its adapter, builds the use cases from them, and registers the global guard. */
@Module({})
export class AuthModule {
  static forRoot(ports: AuthPorts): DynamicModule {
    return {
      module: AuthModule,
      controllers: [AuthController, ConnectController, ConnectionsController],
      providers: [
        { provide: IDENTITY_PROVIDER, useValue: ports.identityProvider },
        { provide: TOKEN_VERIFIER, useValue: ports.tokenVerifier },
        { provide: SESSION_STORE, useValue: ports.sessionStore },
        { provide: CONNECTION_STORE, useValue: ports.connectionStore },
        { provide: APPROVAL_REQUESTS, useValue: ports.approvalRequests ?? new NoApprovalRequests() },
        { provide: APP_TOKENS, useValue: ports.appTokens ?? new NoAppTokens() },
        { provide: OAUTH_RECORD_HISTORY, useValue: ports.oauthRecordHistory ?? new NoOAuthRecordHistory() },
        {
          provide: ManageConnections,
          inject: [CONNECTION_STORE, APP_TOKENS, CLOCK],
          useFactory: (connections: ConnectionStore, tokens: AppTokens, clock: Clock) => new ManageConnections(connections, tokens, clock),
        },
        {
          provide: AuthenticateApp,
          inject: [APP_TOKENS, CONNECTION_STORE, CLOCK, APP_CONFIG],
          useFactory: (tokens: AppTokens, connections: ConnectionStore, clock: Clock, config: AppConfig) =>
            new AuthenticateApp(tokens, connections, clock, `${config.siteOrigin}${MCP_RESOURCE_PATH}`),
        },
        {
          provide: ConnectionApproval,
          inject: [APPROVAL_REQUESTS, CONNECTION_STORE, RANDOM_SOURCE, CLOCK],
          useFactory: (requests: ApprovalRequests, connections: ConnectionStore, random: RandomSource, clock: Clock) =>
            new ConnectionApproval(requests, connections, random, clock),
        },
        {
          provide: StartSignIn,
          inject: [IDENTITY_PROVIDER, RANDOM_SOURCE, CLOCK],
          useFactory: (identity: IdentityProvider, random: RandomSource, clock: Clock) => new StartSignIn(identity, random, clock),
        },
        {
          provide: CompleteSignIn,
          inject: [IDENTITY_PROVIDER, TOKEN_VERIFIER, SESSION_STORE, RANDOM_SOURCE, CLOCK],
          useFactory: (identity: IdentityProvider, verifier: TokenVerifier, store: SessionStore, random: RandomSource, clock: Clock) =>
            new CompleteSignIn(identity, verifier, store, random, clock),
        },
        {
          provide: AuthenticateRequest,
          inject: [SESSION_STORE, CLOCK],
          useFactory: (store: SessionStore, clock: Clock) => new AuthenticateRequest(store, clock),
        },
        {
          provide: SignOut,
          inject: [SESSION_STORE, CLOCK, IDENTITY_PROVIDER],
          useFactory: (store: SessionStore, clock: Clock, identity: IdentityProvider) => new SignOut(store, clock, identity),
        },
        {
          provide: CleanUpSessions,
          inject: [SESSION_STORE, CONNECTION_STORE, OAUTH_RECORD_HISTORY, CLOCK],
          useFactory: (store: SessionStore, connections: ConnectionStore, oauthRecords: OAuthRecordHistory, clock: Clock) =>
            new CleanUpSessions(store, connections, oauthRecords, clock),
        },
        { provide: APP_GUARD, useClass: SessionGuard },
      ],
      exports: [CleanUpSessions],
    };
  }
}
