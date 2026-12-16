import { AuthenticateRequest } from '../../src/auth/application/authenticate-request.js';
import { CleanUpSessions } from '../../src/auth/application/clean-up-sessions.js';
import { CompleteSignIn } from '../../src/auth/application/complete-sign-in.js';
import { SignOut } from '../../src/auth/application/sign-out.js';
import { StartSignIn } from '../../src/auth/application/start-sign-in.js';
import { FakeClock } from './fake-clock.js';
import { FakeIdentityProvider } from './fake-identity-provider.js';
import { FakeRandomSource } from './fake-random-source.js';
import { FakeSecretBox } from './fake-secret-box.js';
import { FakeTokenVerifier } from './fake-token-verifier.js';
import { InMemorySessionStore } from './in-memory-session-store.js';

/** Every auth use case wired to fresh fakes, plus a helper that signs the admin in. */
export function authFixture() {
  const clock = new FakeClock();
  const random = new FakeRandomSource();
  const identityProvider = new FakeIdentityProvider();
  const tokenVerifier = new FakeTokenVerifier();
  const secretBox = new FakeSecretBox();
  const sessions = new InMemorySessionStore();
  const startSignIn = new StartSignIn(identityProvider, random, clock);
  const completeSignIn = new CompleteSignIn(identityProvider, tokenVerifier, sessions, secretBox, random, clock);
  const authenticateRequest = new AuthenticateRequest(sessions, identityProvider, tokenVerifier, secretBox, clock);
  const signOut = new SignOut(sessions, identityProvider, secretBox, clock);
  const cleanUpSessions = new CleanUpSessions(sessions, clock);
  let codes = 0;

  /** Runs login and callback for the admin; returns the new session key. */
  async function signInAdmin(previousSessionKey?: string): Promise<string> {
    const { signIn } = startSignIn.execute({ returnTo: '/admin' });
    tokenVerifier.issueAdminIdToken(signIn.nonce);
    codes += 1;
    const result = await completeSignIn.execute({ signIn, code: `code-${codes}`, state: signIn.state, previousSessionKey });
    if (!result.ok) throw new Error(`sign-in failed: ${result.reason}`);
    return result.sessionKey;
  }

  return { clock, random, identityProvider, tokenVerifier, secretBox, sessions, startSignIn, completeSignIn, authenticateRequest, signOut, cleanUpSessions, signInAdmin };
}
