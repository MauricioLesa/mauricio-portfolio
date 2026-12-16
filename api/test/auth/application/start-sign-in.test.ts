import { describe, expect, it } from 'vitest';
import { authFixture } from '../../fakes/auth-fixture.js';

describe('StartSignIn', () => {
  it('creates fresh state, nonce and verifier, and puts state and nonce in the provider URL', () => {
    const { startSignIn, clock, identityProvider } = authFixture();
    const { redirectUrl, signIn } = startSignIn.execute({ returnTo: '/admin/kanban' });
    expect(new Set([signIn.state, signIn.nonce, signIn.codeVerifier]).size).toBe(3);
    expect(signIn.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(redirectUrl).toContain(`state=${signIn.state}`);
    expect(redirectUrl).toContain(`nonce=${signIn.nonce}`);
    expect(identityProvider.verifiersSeen.authorize).toStrictEqual([signIn.codeVerifier]);
    expect(signIn).toMatchObject({ returnTo: '/admin/kanban', issuedAt: clock.now() });
  });

  it('gives each sign-in different values', () => {
    const { startSignIn } = authFixture();
    const first = startSignIn.execute({ returnTo: '/admin' }).signIn;
    const second = startSignIn.execute({ returnTo: '/admin' }).signIn;
    expect(second.state).not.toBe(first.state);
    expect(second.codeVerifier).not.toBe(first.codeVerifier);
  });

  it('replaces an unsafe return path with /admin', () => {
    const { startSignIn } = authFixture();
    expect(startSignIn.execute({ returnTo: '//evil.example' }).signIn.returnTo).toBe('/admin');
  });

  it('writes nothing to the session store and calls no encryption', () => {
    const { startSignIn, sessions, secretBox } = authFixture();
    for (let index = 0; index < 100; index += 1) startSignIn.execute({ returnTo: '/admin' });
    expect(sessions.sessions.size).toBe(0);
    expect(sessions.audit).toHaveLength(0);
    expect(secretBox.calls).toHaveLength(0);
  });
});
