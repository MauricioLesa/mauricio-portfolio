import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CLOCK, type Clock } from '../shared/application/ports/clock.js';
import { RANDOM_SOURCE, type RandomSource } from '../shared/application/ports/random-source.js';
import { AuthenticateRequest } from './application/authenticate-request.js';
import { CompleteSignIn } from './application/complete-sign-in.js';
import { IDENTITY_PROVIDER, type IdentityProvider } from './application/ports/identity-provider.js';
import { SECRET_BOX, type SecretBox } from './application/ports/secret-box.js';
import { SESSION_STORE, type SessionStore } from './application/ports/session-store.js';
import { TOKEN_VERIFIER, type TokenVerifier } from './application/ports/token-verifier.js';
import { SignOut } from './application/sign-out.js';
import { StartSignIn } from './application/start-sign-in.js';
import { AuthController } from './adapters/inbound/http/auth.controller.js';
import { SessionGuard } from './adapters/inbound/http/session.guard.js';
import {
  NotConfiguredIdentityProvider,
  NotConfiguredSecretBox,
  NotConfiguredSessionStore,
  NotConfiguredTokenVerifier,
} from './adapters/outbound/not-configured.js';

/** The adapters behind the auth ports; tests pass fakes. */
export interface AuthPorts {
  identityProvider: IdentityProvider;
  tokenVerifier: TokenVerifier;
  sessionStore: SessionStore;
  secretBox: SecretBox;
}

/** Until the outbound adapters exist, every port fails closed (see not-configured.ts). */
export function notConfiguredAuthPorts(): AuthPorts {
  return {
    identityProvider: new NotConfiguredIdentityProvider(),
    tokenVerifier: new NotConfiguredTokenVerifier(),
    sessionStore: new NotConfiguredSessionStore(),
    secretBox: new NotConfiguredSecretBox(),
  };
}

const PORTS = [IDENTITY_PROVIDER, TOKEN_VERIFIER, SESSION_STORE, SECRET_BOX, CLOCK, RANDOM_SOURCE] as const;
type PortTuple = [IdentityProvider, TokenVerifier, SessionStore, SecretBox, Clock, RandomSource];

/** Binds each auth port to its adapter, builds the use cases from them, and registers the global guard. */
@Module({})
export class AuthModule {
  static forRoot(ports: AuthPorts): DynamicModule {
    return {
      module: AuthModule,
      controllers: [AuthController],
      providers: [
        { provide: IDENTITY_PROVIDER, useValue: ports.identityProvider },
        { provide: TOKEN_VERIFIER, useValue: ports.tokenVerifier },
        { provide: SESSION_STORE, useValue: ports.sessionStore },
        { provide: SECRET_BOX, useValue: ports.secretBox },
        {
          provide: StartSignIn,
          inject: [...PORTS],
          useFactory: (...[identity, , , , clock, random]: PortTuple) => new StartSignIn(identity, random, clock),
        },
        {
          provide: CompleteSignIn,
          inject: [...PORTS],
          useFactory: (...[identity, verifier, store, box, clock, random]: PortTuple) =>
            new CompleteSignIn(identity, verifier, store, box, random, clock),
        },
        {
          provide: AuthenticateRequest,
          inject: [...PORTS],
          useFactory: (...[identity, verifier, store, box, clock]: PortTuple) => new AuthenticateRequest(store, identity, verifier, box, clock),
        },
        {
          provide: SignOut,
          inject: [...PORTS],
          useFactory: (...[identity, , store, box, clock]: PortTuple) => new SignOut(store, identity, box, clock),
        },
        { provide: APP_GUARD, useClass: SessionGuard },
      ],
    };
  }
}
