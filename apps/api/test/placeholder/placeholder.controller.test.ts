import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_ECHO_TEXT_LENGTH, PlaceholderController } from '../../src/placeholder/placeholder.controller.js';
import { SITE_ORIGIN, startTestApp } from '../fakes/test-app.js';

describe('bearerReceived', () => {
  const controller = new PlaceholderController();

  it.each([
    ['Bearer x', true],
    ['bearer x', true],
    ['AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261220/us-east-2/lambda/aws4_request, SignedHeaders=host, Signature=abc', false],
    ['Bearer', false],
    [undefined, false],
  ])('Authorization %s → %s', (authorization, expected) => {
    expect(controller.read(authorization)).toStrictEqual({ message: 'placeholder', bearerReceived: expected });
  });
});

describe('POST /api/v1/placeholder/echo', () => {
  let testApp: Awaited<ReturnType<typeof startTestApp>>;
  let headers: Record<string, string>;

  beforeAll(async () => {
    testApp = await startTestApp();
    const { sessionKey, csrfToken } = await testApp.signIn();
    headers = { 'Content-Type': 'application/json', cookie: `__Host-session=${sessionKey}`, 'X-CSRF-Token': csrfToken, Origin: SITE_ORIGIN };
  });

  afterAll(async () => {
    await testApp.app.close();
  });

  const echo = (body: string) => testApp.send('/api/v1/placeholder/echo', { method: 'POST', headers, body });

  it.each([
    ['ASCII', '{"text":"hello"}'],
    // ñ is 2 bytes and 🙂 is 4 bytes in UTF-8, so the byte count differs from the string length.
    ['multi-byte UTF-8', '{ "text": "señal 🙂" }'],
  ])('answers the byte count of an %s body as sent', async (_case, body) => {
    const response = await echo(body);
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ bytes: Buffer.byteLength(body, 'utf8'), bearerReceived: false });
  });

  it.each([
    ['an unknown field', '{"text":"hi","extra":1}'],
    ['a text over the length limit', JSON.stringify({ text: 'a'.repeat(MAX_ECHO_TEXT_LENGTH + 1) })],
    ['no text', '{}'],
  ])('refuses %s with 400', async (_case, body) => {
    const response = await echo(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: 'invalid_body' });
  });
});
