import { type CryptoKey, type JWK, SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { JoseTokenVerifier } from '../../../../src/auth/adapters/outbound/cognito/jose-token-verifier.js';

const ISSUER = 'https://cognito-idp.us-east-2.amazonaws.com/us-east-2_test';
const CLIENT_ID = 'client123';
let signingKey: CryptoKey;
let otherKey: CryptoKey;
let verifier: JoseTokenVerifier;

beforeAll(async () => {
  const signing = await generateKeyPair('RS256', { extractable: true });
  signingKey = signing.privateKey;
  ({ privateKey: otherKey } = await generateKeyPair('RS256'));
  const keys: JWK[] = [{ ...(await exportJWK(signing.publicKey)), kid: 'k1', alg: 'RS256' }];
  verifier = new JoseTokenVerifier({ issuer: ISSUER, clientId: CLIENT_ID }, createLocalJWKSet({ keys }));
});

/** A token signed with kid "k1" (or the given key), issued now and valid for an hour unless the claims say otherwise. */
async function token(claims: Record<string, unknown>, options: { key?: CryptoKey; kid?: string; expiresIn?: number } = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ iss: ISSUER, sub: 'user-1', iat: now, exp: now + (options.expiresIn ?? 3600), ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: options.kid ?? 'k1' })
    .sign(options.key ?? signingKey);
}

const ACCESS = { token_use: 'access', client_id: CLIENT_ID, 'cognito:groups': ['admin', 7] };
const ID = { token_use: 'id', aud: CLIENT_ID, nonce: 'n1', email: 'admin@example.com' };

describe('JoseTokenVerifier access tokens', () => {
  it('accepts a valid access token and keeps only string groups', async () => {
    expect(await verifier.verifyAccessToken(await token(ACCESS))).toStrictEqual({ sub: 'user-1', groups: ['admin'] });
  });

  it('accepts a token expired by less than the 60 s tolerance', async () => {
    expect(await verifier.verifyAccessToken(await token(ACCESS, { expiresIn: -30 }))).toMatchObject({ sub: 'user-1' });
  });

  it.each([
    ['an ID token', { ...ACCESS, token_use: 'id' }, {}],
    ['another client', { ...ACCESS, client_id: 'other' }, {}],
    ['another issuer', { ...ACCESS, iss: 'https://evil.example' }, {}],
    ['no sub', { ...ACCESS, sub: undefined }, {}],
    ['an expiry past the tolerance', ACCESS, { expiresIn: -120 }],
    ['an unknown kid', ACCESS, { kid: 'k2' }],
    ['a signature by another key', ACCESS, { swapKey: true }],
  ])('refuses %s', async (_case, claims, options: { expiresIn?: number; kid?: string; swapKey?: boolean }) => {
    const signed = await token(claims, { ...options, ...(options.swapKey ? { key: otherKey } : {}) });
    await expect(verifier.verifyAccessToken(signed)).rejects.toThrow();
  });

  it('refuses an unsigned token and a symmetric one', async () => {
    const header = (alg: string) => Buffer.from(JSON.stringify({ alg, kid: 'k1' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({ ...ACCESS, iss: ISSUER, sub: 'user-1', exp: Math.floor(Date.now() / 1000) + 60 })).toString('base64url');
    await expect(verifier.verifyAccessToken(`${header('none')}.${body}.`)).rejects.toThrow();
    const hs = await new SignJWT({ ...ACCESS, iss: ISSUER, sub: 'user-1' }).setProtectedHeader({ alg: 'HS256', kid: 'k1' }).setExpirationTime('1h').sign(new TextEncoder().encode('x'.repeat(32)));
    await expect(verifier.verifyAccessToken(hs)).rejects.toThrow();
  });
});

describe('JoseTokenVerifier ID tokens', () => {
  it('accepts a valid ID token with the expected nonce', async () => {
    expect(await verifier.verifyIdToken(await token(ID), 'n1')).toStrictEqual({ sub: 'user-1', email: 'admin@example.com' });
  });

  it.each([
    ['another nonce', ID, 'n2'],
    ['another audience', { ...ID, aud: 'other' }, 'n1'],
    ['an access token', { ...ID, token_use: 'access' }, 'n1'],
    ['no email', { ...ID, email: undefined }, 'n1'],
  ])('refuses %s', async (_case, claims, nonce) => {
    await expect(verifier.verifyIdToken(await token(claims), nonce)).rejects.toThrow();
  });
});

describe('cognitoJwks', () => {
  it('fetches the JWKS from the issuer and refetches for an unknown kid at most once a minute', async () => {
    const { cognitoJwks } = await import('../../../../src/auth/adapters/outbound/cognito/jose-token-verifier.js');
    const { generateKeyPair: newKeys, exportJWK: toJwk } = await import('jose');
    const pair = await newKeys('RS256', { extractable: true });
    const jwks = { keys: [{ ...(await toJwk(pair.publicKey)), kid: 'k1', alg: 'RS256' }] };
    const fetched: string[] = [];
    const fetchJwks = async (url: string) => {
      fetched.push(url);
      return new Response(JSON.stringify(jwks), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const remote = new JoseTokenVerifier({ issuer: ISSUER, clientId: CLIENT_ID }, cognitoJwks(ISSUER, fetchJwks as never));
    const signed = (kid: string) => token(ACCESS, { kid, key: pair.privateKey });
    const start = Date.now();
    const spy = vi.spyOn(Date, 'now');
    try {
      spy.mockReturnValue(start);
      await remote.verifyAccessToken(await signed('k1'));
      spy.mockReturnValue(start + 45_000);
      await expect(remote.verifyAccessToken(await signed('k9'))).rejects.toThrow();
      expect(fetched).toStrictEqual([`${ISSUER}/.well-known/jwks.json`]);
      spy.mockReturnValue(start + 61_000);
      await expect(remote.verifyAccessToken(await signed('k9'))).rejects.toThrow();
      expect(fetched).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }
  });
});
