import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CODEX_CLIENT_ID } from '../../../../src/auth/adapters/inbound/http/oauth-server.js';
import { startAppSignIn } from '../../../fakes/app-sign-in.js';
import { SITE_ORIGIN, startTestApp } from '../../../fakes/test-app.js';

let signIn: Awaited<ReturnType<typeof startAppSignIn>>;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeAll(async () => {
  signIn = await startAppSignIn();
}, 60_000);

afterAll(() => signIn.app.app.close());

const rows = (sql: string) => signIn.rows(sql);
const adminBrowser = () => signIn.adminBrowser();
const startSignIn = (...args: Parameters<typeof signIn.startSignIn>) => signIn.startSignIn(...args);
const answer = (...args: Parameters<typeof signIn.answer>) => signIn.answer(...args);
const grantedScope = async (landed: URL) => (await signIn.exchange(landed)).scope;
const app = { send: (...args: Parameters<typeof signIn.app.send>) => signIn.app.send(...args) };

describe('approving an app', () => {
  it('shows the request to the browser that started it', async () => {
    const browser = await adminBrowser();
    const id = await startSignIn(browser);
    expect(await (await browser.send(`/api/auth/connect/${id}`)).json()).toStrictEqual({
      clientName: 'Codex',
      redirectHost: '127.0.0.1:53121',
      loopback: true,
      permissions: ['kanban:read', 'kanban:write'],
    });
  });

  it('is refused to an admin session without the interaction cookie', async () => {
    const id = await startSignIn(await adminBrowser());
    const other = await adminBrowser();
    expect((await other.send(`/api/auth/connect/${id}`)).status).toBe(404);
    expect((await other.send(`/api/auth/connect/${id}/approve`, { method: 'POST', body: { permissions: ['kanban:read'] } })).status).toBe(404);
    expect((await other.send(`/api/auth/connect/${id}/refuse`, { method: 'POST' })).status).toBe(404);
  });

  it('needs a session, and the CSRF token on writes', async () => {
    const browser = await adminBrowser();
    const id = await startSignIn(browser);
    expect((await app.send(`/api/auth/connect/${id}`)).status).toBe(401);
    const cookie = [...browser.cookies].map(([name, c]) => `${name}=${c.value}`).join('; ');
    expect((await app.send(`/api/auth/connect/${id}/refuse`, { method: 'POST', headers: { cookie, origin: SITE_ORIGIN } })).status).toBe(403);
  });

  it('gives the app a token with the permissions granted, and stores the connection with its audit row', async () => {
    const browser = await adminBrowser();
    const landed = await answer(browser, await startSignIn(browser), 'approve', ['kanban:read', 'kanban:write']);
    expect(await grantedScope(landed)).toBe('kanban:read kanban:write');
    const [connection] = await rows("SELECT * FROM connections WHERE permissions = 'kanban:read kanban:write'");
    expect(connection).toMatchObject({ client_id: CODEX_CLIENT_ID, client_name: 'Codex', revoked_at: null });
    expect(await rows("SELECT action FROM audit_entries WHERE action = 'connection_approved'")).not.toHaveLength(0);
  });

  it('gives only read when the admin leaves write out', async () => {
    const browser = await adminBrowser();
    expect(await grantedScope(await answer(browser, await startSignIn(browser), 'approve', ['kanban:read']))).toBe('kanban:read');
  });

  it('sends a refused app back with access_denied and stores only the audit row', async () => {
    const before = (await rows('SELECT id FROM connections')).length;
    const browser = await adminBrowser();
    const landed = await answer(browser, await startSignIn(browser), 'refuse');
    expect(landed.searchParams.get('error')).toBe('access_denied');
    expect(await rows('SELECT id FROM connections')).toHaveLength(before);
    expect(await rows("SELECT action FROM audit_entries WHERE action = 'connection_refused'")).not.toHaveLength(0);
  });

  it('answers 409 to a second answer, and refuses to approve when nothing grantable was asked for', async () => {
    const browser = await adminBrowser();
    const id = await startSignIn(browser);
    expect((await browser.send(`/api/auth/connect/${id}/approve`, { method: 'POST', body: { permissions: [] } })).status).toBe(200);
    expect((await browser.send(`/api/auth/connect/${id}/refuse`, { method: 'POST' })).status).toBe(409);
    const nothing = await startSignIn(browser, 'offline_access');
    expect((await browser.send(`/api/auth/connect/${nothing}/approve`, { method: 'POST', body: { permissions: ['kanban:read'] } })).status).toBe(422);
  });

  it('refuses a body with anything but known permissions', async () => {
    const browser = await adminBrowser();
    const id = await startSignIn(browser);
    for (const body of [{ permissions: ['kanban:delete'] }, { permissions: [], extra: true }, {}]) {
      expect((await browser.send(`/api/auth/connect/${id}/approve`, { method: 'POST', body })).status).toBe(400);
    }
  });

  it('answers 404 while the OAuth server is off', async () => {
    const plain = await startTestApp();
    const { sessionKey } = await plain.signIn();
    expect((await plain.send('/api/auth/connect/any-id', { headers: { cookie: `__Host-session=${sessionKey}` } })).status).toBe(404);
    await plain.app.close();
  });
});
